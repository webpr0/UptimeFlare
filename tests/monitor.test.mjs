import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'

test('compiled services, SQLite outbox, password coverage and artifact canaries', async (t) => {
  const secrets = Object.fromEntries(
    ['PANEL_PASSWORD', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'CLOUDFLARE_API_TOKEN'].map(
      (key) => [key, crypto.randomUUID()]
    )
  )
  execFileSync(process.execPath, ['build.mjs', '--fixture'], {
    env: { ...process.env, ...secrets },
  })
  const cron = (await import('../build/test/cron.mjs')).default
  const pages = (await import('../build/test/pages/_worker.js')).default
  for (const name of await readdir('build/test/pages')) {
    const body = await readFile('build/test/pages/' + name)
    for (const value of Object.values(secrets)) assert.equal(body.includes(value), false)
  }

  const sqlite = new DatabaseSync(':memory:')
  t.after(() => sqlite.close())
  sqlite.exec(await readFile('init.sql', 'utf8'))
  // D1 adapter executes the production SQL and batch transaction against real SQLite.
  const db = {
    prepare(sql) {
      const statement = sqlite.prepare(sql)
      let args = []
      return {
        bind(...values) {
          args = values
          return this
        },
        first(column) {
          const row = statement.get(...args)
          return column ? row?.[column] : row
        },
        run() {
          return { meta: statement.run(...args) }
        },
      }
    },
    batch(statements) {
      sqlite.exec('BEGIN')
      try {
        const results = statements.map((s) => s.run())
        sqlite.exec('COMMIT')
        return results
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  }
  let http = 503
  const messages = []
  let attempts = 0
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === 'https://pilot.invalid/') return new Response(null, { status: http })
    assert.equal(url, 'https://api.telegram.org/bot' + secrets.TELEGRAM_BOT_TOKEN + '/sendMessage')
    attempts++
    if (attempts === 1)
      return Response.json({ ok: false, parameters: { retry_after: 120 } }, { status: 429 })
    messages.push(JSON.parse(init.body).text)
    return Response.json({ ok: true })
  })
  const warnings = []
  t.mock.method(console, 'warn', (...args) => warnings.push(args.join(' ')))
  const env = {
    ...secrets,
    UPTIMEFLARE_D1: db,
    ASSETS: {
      fetch: async (req) => {
        let path = new URL(req.url).pathname
        if (path === '/') path = '/index.html'
        return new Response(await readFile('build/test/pages' + path))
      },
    },
  }
  const tick = (n) => cron.scheduled({ scheduledTime: (1800000000 + n) * 1000 }, env)
  await tick(0)
  await tick(60)
  assert.equal(attempts, 0)
  await tick(180) // missed grace boundary
  assert.equal(attempts, 1)
  http = 502
  await tick(240)
  http = 200
  await tick(300)
  assert.deepEqual(
    sqlite
      .prepare('SELECT kind,sent FROM outbox ORDER BY id')
      .all()
      .map((r) => [r.kind, r.sent]),
    [
      ['DOWN', 0],
      ['UP', 0],
    ]
  )
  assert.equal(attempts, 1)
  sqlite.exec('UPDATE outbox SET retry_at=0')
  await Promise.all([tick(360), tick(360)])
  await tick(360)
  assert.deepEqual(
    messages.map((s) => s.split(' ')[1]),
    ['DOWN', 'UP']
  )
  assert.equal(attempts, 3)
  http = 503
  await tick(420)
  http = 200
  await tick(480)
  assert.equal(attempts, 3)
  assert.deepEqual(warnings, ['Telegram delivery deferred'])
  for (const host of [
    'panel.example',
    'kost-uptime-panel.pages.dev',
    'test.kost-uptime-panel.pages.dev',
  ]) {
    for (const path of [
      '/',
      '/incidents',
      '/api/data',
      '/api/badge?id=pilot',
      '/api/panel',
      '/app.js',
      '/app.css',
      '/favicon.png',
    ]) {
      for (const [password, status] of [
        [null, 401],
        ['bad', 401],
        [secrets.PANEL_PASSWORD, 200],
      ]) {
        const headers = password ? { authorization: 'Basic ' + btoa('monitor:' + password) } : {}
        const req = new Request('https://' + host + path, { headers })
        const result = await pages.fetch(req, env)
        assert.equal(result.status, status, host + path)
        if (status === 200 && path === '/api/data')
          assert.equal((await result.json()).monitors.pilot.up, true)
        assert.match(result.headers.get('cache-control'), /no-store/)
        if (status === 200)
          assert.equal((await pages.fetch(req, { ...env, PANEL_PASSWORD: undefined })).status, 401)
      }
    }
  }
})

test('monitor timeout includes response body', async (t) => {
  const { outputFiles } = await build({
    entryPoints: ['worker/src/monitor.ts'],
    bundle: true,
    format: 'esm',
    write: false,
  })
  const { getStatus } = await import(
    'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
  )
  t.mock.method(globalThis, 'fetch', async (_url, { signal }) => ({
    ok: true,
    status: 200,
    text: () =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
  }))
  const status = await getStatus({
    method: 'GET',
    target: 'https://slow.invalid',
    responseKeyword: 'OK',
    timeout: 25,
  })
  assert.equal(status.err, 'Timeout')
  assert.ok(status.ping < 1500)
})
