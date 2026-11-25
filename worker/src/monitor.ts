import type { MonitorTarget } from '../../types/config'

export async function getStatus(monitor: MonitorTarget) {
  const start = Date.now()
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), monitor.timeout ?? 10000)
  let error = ''
  try {
    if (
      new URL(monitor.target).protocol !== 'https:' ||
      monitor.method !== 'GET' ||
      monitor.checkProxy
    )
      throw new Error('Unsupported monitor')
    const response = await fetch(monitor.target, {
      signal: controller.signal,
      redirect: 'manual',
      cache: 'no-store',
    })
    if (!(monitor.expectedCodes?.includes(response.status) ?? response.ok))
      error = 'HTTP ' + response.status
    else if (monitor.responseKeyword || monitor.responseForbiddenKeyword) {
      const text = await response.text()
      if (
        (monitor.responseKeyword && !text.includes(monitor.responseKeyword)) ||
        (monitor.responseForbiddenKeyword && text.includes(monitor.responseForbiddenKeyword))
      )
        error = 'Unexpected content'
    }
  } catch {
    error = controller.signal.aborted ? 'Timeout' : 'Check failed'
  } finally {
    controller.abort()
    clearTimeout(timeout)
  }
  return { ping: Date.now() - start, up: !error, err: error }
}
