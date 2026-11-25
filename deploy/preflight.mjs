// Run with Node --env-file pointing outside this repository. Read-only calls.
const env = process.env
async function check() {
  for (const key of [
    'CLOUDFLARE_ACCOUNT_ID',
    'CLOUDFLARE_API_TOKEN',
    'TELEGRAM_BOT_TOKEN',
    'TELEGRAM_CHAT_ID',
  ])
    if (!env[key]) throw new Error('Missing ' + key)
  if (!/^[a-f0-9]{32}$/.test(env.CLOUDFLARE_ACCOUNT_ID)) throw new Error('Invalid account ID')
  const base = 'https://api.cloudflare.com/client/v4/accounts/' + env.CLOUDFLARE_ACCOUNT_ID
  const cf = async (path) => {
    const response = await fetch(base + path, {
      headers: { Authorization: 'Bearer ' + env.CLOUDFLARE_API_TOKEN },
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    })
    const body = await response.json()
    if (!response.ok || !body.success)
      throw new Error('Cloudflare preflight HTTP ' + response.status)
    return body
  }
  // Inspect all list pages, including projects outside the first page.
  for (const [path, name] of [
    ['/workers/scripts', 'kost-uptime-cron'],
    ['/pages/projects', 'kost-uptime-panel'],
    ['/d1/database', 'kost-uptime-state'],
  ]) {
    let page = 1
    while (true) {
      const body = await cf(path + '?page=' + page)
      if (!Array.isArray(body.result)) throw new Error('Unexpected resource list')
      if (body.result.some((r) => r.name === name || r.id === name))
        throw new Error('Name already in use: ' + name)
      if (body.result_info?.cursor) throw new Error('Cursor pagination requires review')
      if (!body.result_info || page >= body.result_info.total_pages || body.result.length === 0)
        break
      if (
        !Number.isInteger(body.result_info.total_pages) &&
        body.result.length < body.result_info.per_page
      )
        break
      if (page >= 10000 || (body.result_info.page && body.result_info.page !== page))
        throw new Error('Unexpected resource list')
      page++
    }
    console.log('Available in account:', name)
  }
  const telegram = async (method, data) => {
    const response = await fetch(
      'https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/' + method,
      {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        signal: AbortSignal.timeout(10000),
      }
    )
    const result = await response.json()
    if (!response.ok || !result.ok) throw new Error('Telegram identity lookup failed')
    return result.result
  }
  const bot = await telegram('getMe', {})
  const chat = await telegram('getChat', { chat_id: env.TELEGRAM_CHAT_ID })
  if (!bot.is_bot || String(chat.id) !== env.TELEGRAM_CHAT_ID)
    throw new Error('Telegram identity mismatch')
  console.log(
    'Confirm before first send:',
    JSON.stringify({
      bot: bot.username,
      chatType: chat.type,
      chat: chat.title || chat.username || chat.first_name,
    })
  )
}
check().catch((error) => {
  // Transport errors can contain the credential-bearing request URL.
  const safe =
    /^(Missing [A-Z_]+|Invalid account ID|Cloudflare preflight HTTP \d+|Name already in use: kost-uptime-[a-z]+|Unexpected resource list|Cursor pagination requires review|Telegram identity (lookup failed|mismatch))$/
  console.error(safe.test(error.message) ? error.message : 'Preflight failed')
  process.exitCode = 1
})
