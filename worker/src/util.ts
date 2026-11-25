import type { Env } from './index'

export async function deliver(env: Env) {
  const db = env.UPTIMEFLARE_D1
  for (let count = 0; count < 4; count++) {
    const lease = crypto.randomUUID()
    // Only the oldest pending event can be leased. A recovery cannot overtake a failure.
    const row = await db
      .prepare(
        `UPDATE outbox SET lease=?, retry_at=unixepoch()+90
      WHERE id=(SELECT id FROM outbox WHERE sent=0 ORDER BY id LIMIT 1)
      AND retry_at<=unixepoch() RETURNING id, message`
      )
      .bind(lease)
      .first<{ id: number; message: string }>()
    if (!row) return
    let delay = 60
    let sent = false
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 8000)
    try {
      if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) throw new Error()
      const response = await fetch(
        'https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/sendMessage',
        {
          method: 'POST',
          redirect: 'manual',
          signal: controller.signal,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: row.message }),
        }
      )
      const result = (await response.json()) as {
        ok: boolean
        parameters?: { retry_after?: number }
      }
      sent = response.ok && result.ok === true
      delay = Math.max(delay, Number(result.parameters?.retry_after) || 0)
    } catch {
      // Never log provider errors, URLs or payloads.
    } finally {
      controller.abort()
      clearTimeout(timeout)
    }
    await db
      .prepare(
        'UPDATE outbox SET sent=?, retry_at=unixepoch()+?, lease=NULL WHERE id=? AND lease=?'
      )
      .bind(Number(sent), delay, row.id, lease)
      .run()
    if (!sent) {
      console.warn('Telegram delivery deferred')
      return
    }
  }
}
