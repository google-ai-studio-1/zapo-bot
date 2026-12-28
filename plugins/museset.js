const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

function normalizeUrl(raw) {
  let url = raw.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url
  try {
    url = new URL(url).origin
  } catch {}
  return url
}

async function keyStatus(url, key) {
  try {
    const response = await fetch(`${url}/api/question`, {
      headers: { 'x-bridge-key': key, 'user-agent': USER_AGENT },
    })
    return response.status
  } catch {
    return 0
  }
}

export default {
  name: 'museset',
  description: 'Store the Muse bridge url and key',
  usage: '.museset <url> <key>',
  async execute(ctx) {
    if (!ctx.isOwner) {
      await ctx.reply('Only the owner can use this command.')
      return
    }
    const rawUrl = ctx.args[0] || ''
    const key = ctx.args[1] || ''
    if (!rawUrl || !key) {
      await ctx.reply('Usage: .museset <url> <key>')
      return
    }
    const url = normalizeUrl(rawUrl)
    const status = await keyStatus(url, key)
    if (status === 401) {
      await ctx.reply('The key is wrong. Check the key and try again.')
      return
    }
    if (status !== 200) {
      await ctx.reply('Could not reach the bridge at that URL. Check the URL and try again.')
      return
    }
    await ctx.db.setBridgeConfig(url, key)
    const muse = ctx.plugins.get('muse')
    if (muse && typeof muse.reconnect === 'function') muse.reconnect()
    await ctx.reply('Bridge configured.')
  }
}
