
function decodeEntities(text) {
  return text.replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
}

function parseMeta(html) {
  const meta = {}
  for (const tag of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = {}
    for (const attr of tag[0].matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)) attrs[attr[1].toLowerCase()] = decodeEntities(attr[2])
    const key = attrs.property || attrs.name
    if (key && attrs.content !== undefined) meta[key] = attrs.content
  }
  return meta
}

function findProfile(node, target, seen = new Set()) {
  if (!node || typeof node !== 'object' || seen.has(node)) return null
  seen.add(node)
  const values = Object.values(node)
  const scalars = values.filter(value => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
  const matches = scalars.some(value => typeof value === 'string' && (value.toLowerCase() === target.toLowerCase() || value.endsWith(`/${target}`) || value.endsWith(`/${target}/`)))
  const numeric = scalars.filter(value => typeof value === 'number' || /^\d+$/.test(String(value)))
  const keys = Object.keys(node)
  const configLike = keys.filter(key => /route|policy|trace|prefetch|attribution/i.test(key)).length
  if (matches && scalars.length > 6 && numeric.length > 1 && configLike === 0 && values.some(value => value && typeof value === 'object')) return node
  for (const value of values) {
    const found = findProfile(value, target, seen)
    if (found) return found
  }
  return null
}

function parseScripts(html, target) {
  let scripts = 0
  for (const match of html.matchAll(/<script[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    scripts++
    let parsed
    try { parsed = JSON.parse(match[1]) } catch { continue }
    const profile = findProfile(parsed, target)
    if (profile) return { profile, scripts }
  }
  return { profile: null, scripts }
}

export default {
  name: 'fbs',
  description: 'Stalk a Facebook account',
  usage: '.fbs <username|id>',
  async execute(ctx) {
    const target = (ctx.args[0] || '').replace(/^@/, '')
    if (!target) { await ctx.reply('Usage: .fbs <username|id>'); return }
    try {
      const url = /^\d+$/.test(target)
        ? `https://www.facebook.com/profile.php?id=${encodeURIComponent(target)}`
        : `https://www.facebook.com/${encodeURIComponent(target)}`
      const response = await fetch(url, {
        headers: { 'user-agent': 'Mozilla/5.0' }
      })
      const html = await response.text()
      const { profile, scripts } = parseScripts(html, target)
      if (profile) {
        const lines = []
        for (const [key, value] of Object.entries(profile)) {
          if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
            if (value !== '' && String(value).length < 300) lines.push(`${key}: ${value}`)
          }
        }
        await ctx.reply(lines.join('\n'))
        return
      }
      const meta = parseMeta(html)
      const groups = new Map()
      for (const [key, value] of Object.entries(meta)) {
        const parts = key.split(':')
        if (parts.length !== 2 || !value) continue
        if (/^[a-z]+([._-][a-z]+)+$/i.test(value) && value.length < 30) continue
        if (!groups.has(parts[0])) groups.set(parts[0], [])
        groups.get(parts[0]).push([parts[1], value])
      }
      const final = new URL(response.url)
      const onTarget = final.pathname.replace(/\/$/, '').endsWith(`/${target}`) || final.searchParams.get('id') === target
      const entries = [...groups.values()].find(group => group.some(([, value]) => value.replace(/\/$/, '') === response.url.replace(/\/$/, '')))
        || (onTarget ? [...groups.values()].sort((a, b) => b.reduce((n, [, v]) => n + v.length, 0) - a.reduce((n, [, v]) => n + v.length, 0))[0] : null) || []
      const hasUrl = entries.length > 0 && onTarget
      if (entries.length < 2 || !hasUrl) {
        if (onTarget) {
          const title = decodeEntities((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/^\(\d+\)\s*/, '').trim())
          const lines = []
          if (title) lines.push(`Title: ${title}`)
          lines.push(`Url: ${response.url}`)
          for (const [key, value] of Object.entries(meta)) {
            if (value && value.length > 30 && !lines.some(line => line.endsWith(value))) lines.push(`${key}: ${value}`)
          }
          const wanted = target.toLowerCase()
          let best = null
          let bestScore = 0
          const seen = new Set()
          const walk = node => {
            if (!node || typeof node !== 'object' || seen.has(node)) return
            seen.add(node)
            if (!Array.isArray(node)) {
              const values = Object.values(node)
              const scalars = values.filter(value => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
              const matches = scalars.some(value => typeof value === 'string' && (value.toLowerCase() === wanted || value.toLowerCase().endsWith(`/${wanted}`) || value.toLowerCase().endsWith(`/${wanted}/`)))
              if (matches && scalars.length >= 2) {
                const numeric = scalars.filter(value => typeof value === 'number' || /^\d+$/.test(String(value))).length
                const configLike = Object.keys(node).filter(key => /route|policy|trace|prefetch|attribution|actor/i.test(key)).length
                const score = scalars.length + numeric * 2 - configLike * 10
                if (score > bestScore) { bestScore = score; best = node }
              }
            }
            for (const value of Object.values(node)) walk(value)
          }
          for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
            const text = match[1].trim()
            if (!text.startsWith('{') && !text.startsWith('[')) continue
            try { walk(JSON.parse(text)) } catch {}
          }
          if (best) {
            for (const [key, value] of Object.entries(best)) {
              if ((typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') && value !== '' && String(value).length < 300) {
                const line = `${key}: ${value}`
                if (!lines.includes(line)) lines.push(line)
              }
            }
          }
          await ctx.reply(lines.join('\n'))
          return
        }
        await ctx.reply(`Facebook account ${target} not found. HTTP ${response.status}, ${html.length} bytes, ${scripts} JSON scripts, final URL ${response.url}, meta keys: ${Object.keys(meta).join(', ') || 'none'}`)
        return
      }
      await ctx.reply(entries.map(([key, value]) => `${key.replace(/[_-]+/g, ' ').replace(/^./, c => c.toUpperCase())}: ${value}`).join('\n'))
    } catch (error) {
      await ctx.reply(`Facebook stalk failed: ${error.message}`)
    }
  }
}

