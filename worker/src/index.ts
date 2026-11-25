import pLimit from 'p-limit'
import { workerConfig } from '../../uptime.config'
import { getStatus } from './monitor'
import { deliver } from './util'
import { CompactedMonitorStateWrapper, getFromStore } from './store'

export interface Env {
  UPTIMEFLARE_D1: D1Database
  TELEGRAM_BOT_TOKEN: string
  TELEGRAM_CHAT_ID: string
}

async function record(tick: number, env: Env) {
  const db = env.UPTIMEFLARE_D1
  const limit = pLimit(4)
  const samples = await Promise.all(
    workerConfig.monitors.map((m) =>
      limit(async () => ({
        monitor: m,
        status: await getStatus(m),
      }))
    )
  )
  // A newer tick can win while these checks are in flight. Rebase on its state.
  for (;;) {
    const previous = await db
      .prepare('SELECT tick FROM checkpoint WHERE id=1')
      .first<number>('tick')
    if (previous === null) throw new Error('Missing checkpoint')
    if (previous >= tick) return
    const state = new CompactedMonitorStateWrapper(await getFromStore(env, 'state'))
    const token = crypto.randomUUID()
    const batch = [
      db
        .prepare('UPDATE checkpoint SET tick=?, token=? WHERE id=1 AND tick=?')
        .bind(tick, token, previous),
    ]
    state.data.overallUp = 0
    state.data.overallDown = 0
    for (const { monitor, status } of samples) {
      const id = monitor.id
      if (!state.incidentLen(id)) {
        state.appendIncident(id, { start: [tick], end: tick, error: ['dummy'] })
      }
      const last = state.incidentLen(id) - 1
      let incident = state.getIncident(id, last)
      const open = incident.end === null
      const reasonChanged = open && incident.error.at(-1) !== status.err
      let kind = ''
      if (status.up) {
        state.data.overallUp++
        if (open) {
          incident.end = tick
          state.setIncident(id, last, incident)
          kind = 'UP'
        }
      } else {
        state.data.overallDown++
        if (!open) {
          incident = { start: [tick], end: null, error: [status.err] }
          state.appendIncident(id, incident)
        } else if (reasonChanged) {
          incident.error.push(status.err)
          incident.start.push(tick)
          state.setIncident(id, last, incident)
        }
        if (tick - incident.start[0] >= (workerConfig.notification?.gracePeriod ?? 0) * 60)
          kind = 'DOWN'
      }
      if (kind) {
        const start = incident.start[0]
        const message =
          monitor.name +
          ' ' +
          kind +
          ' · ' +
          new Date(tick * 1000).toISOString() +
          (status.up ? ' · ' + Math.round((tick - start) / 60) + ' min' : ' · ' + status.err)
        batch.push(
          db
            .prepare(
              `INSERT OR IGNORE INTO outbox(monitor,start,kind,message)
          SELECT ?,?,CASE WHEN ? AND EXISTS(SELECT 1 FROM outbox WHERE monitor=? AND start=? AND kind='DOWN')
              THEN ? ELSE ? END,? WHERE EXISTS(SELECT 1 FROM checkpoint WHERE token=?)
          AND (?='DOWN' OR EXISTS(SELECT 1 FROM outbox WHERE monitor=? AND start=? AND kind='DOWN'))`
            )
            .bind(
              id,
              start,
              Number(
                kind === 'DOWN' &&
                  reasonChanged &&
                  !workerConfig.notification?.skipErrorChangeNotification
              ),
              id,
              start,
              'CHANGE:' + tick,
              kind,
              message,
              token,
              kind,
              id,
              start
            )
        )
      }
      state.appendLatency(id, { loc: 'local', ping: status.ping, time: tick })
      while (state.getFirstLatency(id).time < tick - 43200) state.unshiftLatency(id)
      let trimmed = false
      while (state.incidentLen(id) > 1) {
        const first = state.getIncident(id, 0)
        if (!first.end || first.end >= tick - 90 * 86400) break
        trimmed = true
        state.shiftIncident(id)
      }
      const first = state.getIncident(id, 0)
      const cutoff = tick - 90 * 86400
      if (first.start[0] > cutoff && first.error[0] !== 'dummy' && trimmed) {
        state.unshiftIncident(id, { start: [cutoff], end: cutoff, error: ['dummy'] })
      }
    }
    state.data.lastUpdate = tick
    batch.push(
      db
        .prepare(
          `INSERT OR REPLACE INTO uptimeflare(key,value)
      SELECT 'state',? WHERE EXISTS(SELECT 1 FROM checkpoint WHERE token=?)`
        )
        .bind(state.getCompactedStateStr(), token)
    )
    const result = await db.batch(batch)
    if (result[0].meta.changes) return
  }
}

export default {
  async scheduled(event: ScheduledEvent, env: Env) {
    await record(Math.floor(event.scheduledTime / 1000), env)
    await deliver(env)
  },
}
