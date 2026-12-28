const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const BASE_URL = 'https://musicaldown.com'

export function extractTikTokUrl(text) {
  if (typeof text !== 'string') return null
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const candidate = match[0].replace(/[),.!?\]}]+$/, '')
    let url
    try {
      url = new URL(candidate)
    } catch {
      continue
    }
    const host = url.hostname.toLowerCase()
    if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) return url.toString()
  }
  return null
}

function attr(tag, name) {
  const match = tag.match(new RegExp(`${name}="([^"]*)"`, 'i'))
  return match ? match[1] : null
}

function classList(tag) {
  return (attr(tag, 'class') ?? '').split(/\s+/).filter(Boolean)
}

function decodeEntities(text) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ')
}

function labelText(innerHtml) {
  const withoutIcons = innerHtml.replace(/<i\b[^>]*class="[^"]*material-icons[^"]*"[^>]*>.*?<\/i>/gis, '')
  return decodeEntities(withoutIcons.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
}

export function parseSubmitForm(html) {
  const formMatch = html.match(/<form\b[^>]*id="submit-form"[^>]*>([\s\S]*?)<\/form>/i)
  if (!formMatch) return null
  const formTag = html.match(/<form\b[^>]*id="submit-form"[^>]*>/i)[0]
  const action = attr(formTag, 'action') ?? '/download'
  const fields = {}
  let linkField = null
  for (const input of formMatch[1].matchAll(/<input\b[^>]*>/gi)) {
    const tag = input[0]
    const name = attr(tag, 'name')
    if (!name) continue
    if (attr(tag, 'id') === 'link_url') {
      linkField = name
    } else if ((attr(tag, 'type') ?? '').toLowerCase() === 'hidden') {
      fields[name] = decodeEntities(attr(tag, 'value') ?? '')
    }
  }
  if (!linkField) return null
  return { action: new URL(action, BASE_URL).toString(), linkField, fields }
}

const EVENT_KINDS = {
  mp4_download_click: 'video',
  hd_download_click: 'video-hd',
  watermark_download_click: 'video-watermark',
  mp3_download_click: 'audio',
  mp3_download_dclick: 'audio',
  photo_download_click: 'photo'
}

export function parseResultPage(html) {
  const choices = []
  for (const anchor of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const tag = `<a${anchor[1]}>`
    const classes = classList(tag)
    if (!classes.includes('btn') || !classes.includes('download')) continue
    const event = attr(tag, 'data-event')
    const href = attr(tag, 'href')
    if (!event || !href || !EVENT_KINDS[event]) continue
    choices.push({
      kind: EVENT_KINDS[event],
      event,
      label: labelText(anchor[2]),
      url: decodeEntities(href)
    })
  }
  const photos = []
  for (const card of html.matchAll(
    /<div class="card-image">\s*<img\b[^>]*src="([^"]+)"[^>]*>[\s\S]*?<div class="card-action[^"]*">\s*<a\b([^>]*)>([\s\S]*?)<\/a>/gi
  )) {
    const tag = `<a${card[2]}>`
    if (!classList(tag).includes('btn')) continue
    const href = attr(tag, 'href')
    if (!href) continue
    photos.push({
      kind: 'photo',
      event: attr(tag, 'data-event'),
      label: labelText(card[3]),
      url: decodeEntities(href),
      imageUrl: decodeEntities(card[1])
    })
  }
  const convertMatch = html.match(
    /<button\b([^>]*\bid="SlideButton"[^>]*)>([\s\S]*?)<\/button>/i
  )
  if (convertMatch) {
    const renderMatch =
      html.match(/data-slides="([^"]+)"/) ??
      html.match(/fetch\("https:\/\/render\.muscdn\.app\/slider"[\s\S]*?data:\s*"([^"]+)"/)
    if (renderMatch) {
      choices.unshift({
        kind: 'convert-video',
        event: attr(`<button${convertMatch[1]}>`, 'data-event'),
        label: labelText(convertMatch[2]),
        renderData: renderMatch[1]
      })
    }
  }
  return { choices, photos }
}

function cookieHeaderFrom(jar) {
  return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ')
}

function mergeCookies(jar, response) {
  const setCookies =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean)
  for (const entry of setCookies) {
    const pair = entry.split(';')[0].trim()
    const eq = pair.indexOf('=')
    if (eq > 0) jar.set(pair.slice(0, eq), pair.slice(eq + 1))
  }
}

export async function fetchMusicaldownChoices(link, fetchImpl = fetch) {
  const jar = new Map()
  const headers = {
    'user-agent': BROWSER_USER_AGENT,
    'accept-language': 'en-US,en;q=0.9',
    'x-requested-with': 'XMLHttpRequest',
    origin: BASE_URL,
    referer: `${BASE_URL}/en`
  }
  const home = await fetchImpl(`${BASE_URL}/`, { headers, redirect: 'follow' })
  mergeCookies(jar, home)
  if (!home.ok) return { error: 'unreachable', status: home.status }
  const form = parseSubmitForm(await home.text())
  if (!form) return { error: 'no-form', status: home.status }
  if ('ticket' in form.fields && 'token' in form.fields) {
    const verifyHeaders = {
      ...headers,
      'x-requested-with': 'XMLHttpRequest',
      origin: BASE_URL,
      referer: home.url
    }
    const verify = async (fields) => {
      const sessionCookie = cookieHeaderFrom(jar)
      const response = await fetchImpl(`${BASE_URL}/verify`, {
        method: 'POST',
        headers: { ...verifyHeaders, ...(sessionCookie ? { cookie: sessionCookie } : {}) },
        body: new URLSearchParams(fields)
      })
      mergeCookies(jar, response)
      return { status: response.status, payload: await response.json().catch(() => null) }
    }
    const lang = form.fields.lang ?? 'en'
    let token = (await verify({ action: 'token', lang })).payload?.token
    let submit = token
      ? await verify({ action: 'submit', url: link, lang, token })
      : { status: 0, payload: null }
    if (submit.status === 403) {
      token = (await verify({ action: 'token', lang, retry: '1' })).payload?.token
      submit = token
        ? await verify({ action: 'submit', url: link, lang, token })
        : { status: 0, payload: null }
    }
    if (!submit.payload?.ticket) {
      return { error: 'verify-failed', status: submit.status, finalUrl: home.url }
    }
    form.fields.token = token
    form.fields.ticket = submit.payload.ticket
  }
  const body = new URLSearchParams({ ...form.fields, [form.linkField]: link })
  const cookie = cookieHeaderFrom(jar)
  const result = await fetchImpl(form.action, {
    method: 'POST',
    headers: {
      ...headers,
      'content-type': 'application/x-www-form-urlencoded',
      'x-requested-with': 'XMLHttpRequest',
      referer: home.url,
      origin: BASE_URL,
      ...(cookie ? { cookie } : {})
    },
    body,
    redirect: 'follow'
  })
  mergeCookies(jar, result)
  if (!result.ok) return { error: 'unreachable', status: result.status }
  const parsed = parseResultPage(await result.text())
  if (parsed.choices.length === 0 && parsed.photos.length === 0) {
    return { error: 'no-choices', status: result.status, finalUrl: result.url }
  }
  return { ...parsed, cookie: cookieHeaderFrom(jar), finalUrl: result.url }
}

export async function downloadToBuffer(url, cookie, fetchImpl = fetch) {
  const headers = {
    'user-agent': BROWSER_USER_AGENT,
    referer: `${BASE_URL}/`
  }
  if (cookie) headers.cookie = cookie
  const response = await fetchImpl(url, { headers, redirect: 'follow' })
  if (!response.ok) throw new Error(`download failed with status ${response.status}`)
  return {
    buffer: Buffer.from(await response.arrayBuffer()),
    mimetype: response.headers.get('content-type')?.split(';')[0] ?? null
  }
}

export async function convertSlideshow(renderData, fetchImpl = fetch) {
  const response = await fetchImpl('https://render.muscdn.app/slider', {
    method: 'POST',
    headers: {
      'user-agent': BROWSER_USER_AGENT,
      'content-type': 'application/x-www-form-urlencoded',
      origin: BASE_URL,
      referer: `${BASE_URL}/`
    },
    body: new URLSearchParams({ data: renderData }).toString()
  })
  if (!response.ok) throw new Error(`convert failed with status ${response.status}`)
  const payload = await response.json()
  if (payload?.success !== true || !payload.url) throw new Error('convert returned no video')
  return payload.url
}
