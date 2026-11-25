import { maintenances } from '../../panel.config'
import { workerConfig } from '@/uptime.config'
import type { Env } from '../../worker/src'
import { CompactedMonitorStateWrapper, getFromStore } from '@/worker/src/store'

const headers = {
  'Content-Type': 'application/json',
}

export default async function handler(req: Request, env: Pick<Env, 'UPTIMEFLARE_D1'>): Promise<Response> {
  const compactedState = new CompactedMonitorStateWrapper(await getFromStore(env, 'state'))

  if (compactedState.data.lastUpdate === 0) {
    return new Response(JSON.stringify({ error: 'No data available' }), {
      status: 500,
      headers,
    })
  }

  let monitors: any = {}

  for (let monitor of workerConfig.monitors) {
    if (!compactedState.incidentLen(monitor.id)) continue
    const lastIncident = compactedState.getIncident(
      monitor.id,
      compactedState.incidentLen(monitor.id) - 1
    )

    const isUp = lastIncident?.end !== null
    const latency = compactedState.getLastLatency(monitor.id)
    monitors[monitor.id] = {
      up: isUp,
      latency: latency.ping,
      location: latency.loc,
      message: isUp ? 'OK' : lastIncident?.error[lastIncident.error.length - 1],
    }
  }

  let ret = {
    up: compactedState.data.overallUp,
    down: compactedState.data.overallDown,
    updatedAt: compactedState.data.lastUpdate,
    monitors,
    maintenances,
  }

  return new Response(JSON.stringify(ret), {
    headers,
  })
}
