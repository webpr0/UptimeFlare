import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import assert from 'node:assert/strict'
const { Miniflare, convertV4MiniflareOptions } = createRequire(
  new URL('../worker/package.json', import.meta.url)
)('miniflare')
let status = 503
const events = []
const runtime = new Miniflare(
  convertV4MiniflareOptions({
    modules: [
      {
        type: 'ESModule',
        path: 'qa.js',
        contents:
          "import cron from './cron.mjs'; export default {async fetch(req,env){await cron.scheduled({scheduledTime:Number(new URL(req.url).pathname.slice(1))*1000},env);return new Response('ok')}}",
      },
      {
        type: 'ESModule',
        path: 'cron.mjs',
        contents: await fs.readFile('build/test/cron.mjs', 'utf8'),
      },
    ],
    compatibilityDate: '2026-11-01',
    d1Databases: ['UPTIMEFLARE_D1'],
    bindings: { TELEGRAM_BOT_TOKEN: 'dummy', TELEGRAM_CHAT_ID: 'dummy' },
    outboundService: async (req) => {
      if (new URL(req.url).hostname === 'pilot.invalid') return new Response(null, { status })
      assert.equal(new URL(req.url).hostname, 'api.telegram.org')
      events.push((await req.json()).text.split(' ')[1])
      return Response.json({ ok: true })
    },
  })
)
try {
  const db = await runtime.getD1Database('UPTIMEFLARE_D1')
  for (const sql of (await fs.readFile('init.sql', 'utf8')).split(';').filter((s) => s.trim()))
    await db.prepare(sql).run()
  for (const [tick, code] of [
    [0, 503],
    [60, 503],
    [120, 503],
    [180, 200],
    [180, 200],
  ]) {
    status = code
    const res = await runtime.dispatchFetch('http://qa/' + (1800000000 + tick))
    assert.equal(await res.text(), 'ok')
  }
  assert.deepEqual(events, ['DOWN', 'UP'])
  console.log('workerd with local D1: DOWN, UP, replay passed')
} finally {
  await runtime.dispose()
}
