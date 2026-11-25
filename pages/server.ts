import { workerConfig } from '../uptime.config'
import { getFromStore } from '../worker/src/store'
import data from './api/data'
import badge from './api/badge'

async function authorized(request: Request, password?: string) {
  if (!password) return false
  const encode = new TextEncoder()
  const expected =
    'Basic ' +
    btoa(Array.from(encode.encode('monitor:' + password), (b) => String.fromCharCode(b)).join(''))
  const digest = (value: string) => crypto.subtle.digest('SHA-256', encode.encode(value))
  const [a, b] = await Promise.all([
    digest(expected),
    digest(request.headers.get('Authorization') || ''),
  ])
  const bytes = new Uint8Array(b)
  return new Uint8Array(a).reduce((diff, value, i) => diff | (value ^ bytes[i]), 0) === 0
}

interface PanelEnv {
  PANEL_PASSWORD?: string
  UPTIMEFLARE_D1: D1Database
  ASSETS: { fetch(request: Request): Promise<Response> }
}

export default {
  async fetch(request: Request, env: PanelEnv): Promise<Response> {
    if (!(await authorized(request, env.PANEL_PASSWORD))) {
      return new Response('Unauthorized', {
        status: 401,
        headers: {
          'WWW-Authenticate': 'Basic realm="Monitor", charset="UTF-8"',
          'Cache-Control': 'no-store',
        },
      })
    }
    const path = new URL(request.url).pathname
    let response
    if (path === '/api/data') response = await data(request, env)
    else if (path === '/api/badge') response = await badge(request, env)
    else if (path === '/api/panel') {
      const compactedStateStr = await getFromStore(env, 'state')
      const state = JSON.parse(compactedStateStr ?? '{}')
      const monitors = workerConfig.monitors
        .filter((m) => state.latency?.[m.id])
        .map(({ id, name }) => ({ id, name }))
      response = Response.json({ compactedStateStr, monitors })
    } else {
      const asset =
        path === '/incidents' ? new Request(new URL('/', request.url), request) : request
      response = await env.ASSETS.fetch(asset)
    }
    const result = new Response(response.body, response)
    result.headers.set('Cache-Control', 'private, no-store')
    return result
  },
}
