import vm from 'node:vm'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

function isNumeric(value) {
  return typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))
}

function findProfile(node, username, seen = new Set()) {
  if (!node || typeof node !== 'object' || seen.has(node)) return null
  seen.add(node)
  const values = Object.values(node)
  const user = values.find(value => value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).some(field => typeof field === 'string' && field.toLowerCase() === username.toLowerCase()))
  if (user) {
    const stats = values.find(value => value && typeof value === 'object' && !Array.isArray(value) && value !== user && Object.keys(value).length > 1 && Object.values(value).every(isNumeric))
    if (stats) return { user, stats }
    const userValues = Object.values(user)
    if (userValues.filter(isNumeric).length > 1 && userValues.some(value => typeof value === 'boolean')) {
      return { user, stats: {} }
    }
  }
  for (const value of values) {
    const found = findProfile(value, username, seen)
    if (found) return found
  }
  return null
}

function parseHtmlProfile(html, username) {
  let scripts = 0
  for (const match of html.matchAll(/<script[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    scripts++
    let parsed
    try { parsed = JSON.parse(match[1]) } catch { continue }
    const profile = findProfile(parsed, username)
    if (profile) return { profile, scripts }
  }
  return { profile: null, scripts }
}

function findSdkConfig(node, seen = new Set()) {
  if (!node || typeof node !== 'object' || seen.has(node)) return null
  seen.add(node)
  const values = Object.values(node).filter(value => typeof value === 'string')
  const js = values.find(value => /^https?:\/\/\S+\.js(\?\S*)?$/.test(value))
  const host = values.find(value => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(value))
  const region = values.find(value => /^[a-z]{2,4}(-[a-z]+)?$/i.test(value) && value !== host)
  if (js && host && region) return { js, host, region }
  for (const value of Object.values(node)) {
    const found = findSdkConfig(value, seen)
    if (found) return found
  }
  return null
}

function discoverSdk(html) {
  for (const match of html.matchAll(/<script[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let parsed
    try { parsed = JSON.parse(match[1]) } catch { continue }
    const config = findSdkConfig(parsed)
    if (config) return config
  }
  return null
}

function makeSandbox(cookie, href, timers) {
  const element = () => new Proxy(function () {}, {
    get: (target, prop) => {
      if (prop === 'style') return {}
      if (prop === 'getContext') return () => new Proxy({}, { get: (t, p) => p === 'measureText' ? () => ({ width: 10 }) : () => {}, set: () => true })
      if (prop === 'toDataURL') return () => 'data:,'
      if (prop === 'tagName') return 'DIV'
      if (prop === 'children' || prop === 'childNodes') return []
      if (prop === 'getAttribute') return () => null
      if (prop === 'hasAttribute') return () => false
      if (prop === 'appendChild' || prop === 'removeChild' || prop === 'setAttribute') return () => {}
      return ''
    },
    set: () => true,
    apply: () => element()
  })
  const url = new URL(href)
  const storage = { _: {}, getItem(k) { return this._[k] ?? null }, setItem(k, v) { this._[k] = String(v) }, removeItem(k) { delete this._[k] } }
  const sandbox = {
    console,
    setTimeout: (fn, ms, ...args) => { const id = setTimeout(fn, ms, ...args); timers.add(id); return id },
    clearTimeout: id => { timers.delete(id); clearTimeout(id) },
    setInterval: (fn, ms, ...args) => { const id = setInterval(fn, ms, ...args); timers.add(id); return id },
    clearInterval: id => { timers.delete(id); clearInterval(id) },
    document: {
      cookie, referrer: '', title: 'TikTok', hidden: false, visibilityState: 'visible',
      documentElement: element(), body: element(), head: element(),
      createElement: () => element(),
      querySelector: () => null, querySelectorAll: () => [],
      getElementById: () => null, getElementsByTagName: () => [],
      addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true,
      currentScript: null
    },
    navigator: {
      userAgent: UA, language: 'id-ID', languages: ['id-ID', 'id'], platform: 'Win32',
      hardwareConcurrency: 8, deviceMemory: 8, maxTouchPoints: 0, webdriver: false,
      plugins: [], mimeTypes: [], connection: { effectiveType: '4g' }, vendor: 'Google Inc.',
      product: 'Gecko', appVersion: '5.0', cookieEnabled: true, onLine: true
    },
    location: { href, protocol: url.protocol, host: url.host, hostname: url.hostname, pathname: url.pathname, search: '', hash: '', origin: url.origin },
    localStorage: storage, sessionStorage: storage,
    screen: { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, colorDepth: 24, pixelDepth: 24 },
    innerWidth: 1920, innerHeight: 1080, outerWidth: 1920, outerHeight: 1080, devicePixelRatio: 1,
    history: { length: 2 },
    performance: { now: () => performance.now(), timing: { navigationStart: Date.now() - 1000 }, getEntriesByType: () => [] },
    fetch: globalThis.fetch, Headers, Request, Response, URL, URLSearchParams,
    XMLHttpRequest: class {
      constructor() { this.headers = {}; this.listeners = {} }
      open(method, target) { this.method = method; this.url = target }
      setRequestHeader(k, v) { this.headers[k] = v }
      addEventListener(e, f) { this.listeners[e] = f }
      removeEventListener() {}
      send(body) {
        fetch(this.url, { method: this.method || 'GET', headers: this.headers, body: body || undefined })
          .then(async r => {
            this.status = r.status
            this.responseText = await r.text()
            this.response = this.responseText
            this.readyState = 4
            this.onreadystatechange && this.onreadystatechange()
            this.onload && this.onload()
            this.listeners.load && this.listeners.load()
          })
          .catch(e => { this.onerror && this.onerror(e); this.listeners.error && this.listeners.error(e) })
      }
      getAllResponseHeaders() { return '' }
      getResponseHeader() { return null }
    },
    Image: class {}, Audio: class {},
    matchMedia: q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => new Proxy({}, { get: () => '' }),
    requestAnimationFrame: f => setTimeout(() => f(Date.now()), 16),
    MutationObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    crypto: globalThis.crypto, TextEncoder, TextDecoder, atob, btoa,
    Event: class { constructor(t) { this.type = t } },
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail } },
    addEventListener: () => {}, removeEventListener: () => {},
    dispatchEvent: () => true, postMessage: () => {}, name: '', closed: false, length: 0
  }
  sandbox.window = sandbox
  sandbox.self = sandbox
  sandbox.globalThis = sandbox
  sandbox.top = sandbox
  sandbox.parent = sandbox
  vm.createContext(sandbox)
  return sandbox
}

function randomDigits(length) {
  let out = ''
  while (out.length < length) out += Math.floor(Math.random() * 10)
  return out
}

async function signedApiProfile(username, pageUrl, cookie, sdk) {
  const sdkResponse = await fetch(sdk.js, { headers: { 'user-agent': UA } })
  const sdkCode = await sdkResponse.text()
  const timers = new Set()
  try {
    const sandbox = makeSandbox(cookie, pageUrl, timers)
    vm.runInContext(sdkCode, sandbox)
    const acrawler = Object.values(sandbox).find(value => value && typeof value === 'object' && typeof value.init === 'function' && typeof value.frontierSign === 'function')
    if (!acrawler) throw new Error('signing SDK did not expose its init function')
    const ttwid = (cookie.match(/(?:^|;\s*)ttwid=([^;]+)/) || [])[1]
    acrawler.init({
      aid: 1988, dfp: false, boe: false, intercept: true,
      enablePathList: ['/api/user/detail/'],
      region: sdk.region, apiHost: `https://${sdk.host}`,
      mode: /^(va|ttp)/.test(sdk.region) ? 514 : 516,
      isSDK: false, custom: { ttwid }
    })
    const params = new URLSearchParams({
      aid: '1988', app_name: 'tiktok_web', channel: 'tiktok_web', device_platform: 'web_pc',
      device_id: randomDigits(19), region: 'ID', os: 'windows', referer: '',
      cookie_enabled: 'true', screen_width: '1920', screen_height: '1080',
      browser_language: 'id-ID', browser_platform: 'Win32', browser_name: 'Mozilla',
      browser_version: UA.replace(/^Mozilla\//, ''),
      browser_online: 'true', verifyFp: `verify_${randomDigits(10)}`,
      app_language: 'id', webcast_language: 'id', tz_name: 'Asia/Makassar',
      is_page_visible: 'true', focus_state: 'true', is_fullscreen: 'false',
      history_len: '2', user_is_login: 'false', data_collection_enabled: 'true',
      uniqueId: username
    })
    const response = await sandbox.fetch(`https://www.tiktok.com/api/user/detail/?${params}`, {
      headers: { 'user-agent': UA, cookie, referer: pageUrl }
    })
    const text = await response.text()
    let profile = null
    try { profile = findProfile(JSON.parse(text), username) } catch {}
    return { profile, status: response.status, bytes: text.length, body: text.slice(0, 200) }
  } finally {
    for (const id of timers) { clearTimeout(id); clearInterval(id) }
  }
}

function formatProfile(profile) {
  const lines = []
  for (const [key, value] of Object.entries(profile.user)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      if (value !== '' && !/^https?:\/\//.test(String(value))) lines.push(`${key}: ${value}`)
    }
  }
  for (const [key, value] of Object.entries(profile.stats)) {
    lines.push(`${key}: ${value}`)
  }
  return lines.join('\n')
}

export default {
  name: 'tts',
  description: 'Stalk a TikTok account',
  usage: '.tts @username',
  async execute(ctx) {
    const username = (ctx.args[0] || '').replace(/^@/, '')
    if (!username) {
      await ctx.reply('Usage: .tts @username')
      return
    }
    const pageUrl = `https://www.tiktok.com/@${encodeURIComponent(username)}`
    try {
      const response = await fetch(pageUrl, { headers: { 'user-agent': UA } })
      const cookie = (response.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).join('; ')
      const html = await response.text()
      const { profile, scripts } = parseHtmlProfile(html, username)
      if (profile) {
        await ctx.reply(formatProfile(profile))
        return
      }
      const stages = [`page HTTP ${response.status}, ${html.length} bytes, ${scripts} JSON scripts`]
      const sdk = discoverSdk(html)
      if (sdk) {
        try {
          const api = await signedApiProfile(username, pageUrl, cookie, sdk)
          if (api.profile) {
            await ctx.reply(formatProfile(api.profile))
            return
          }
          stages.push(`signed API HTTP ${api.status}, ${api.bytes} bytes: ${api.body}`)
        } catch (error) {
          stages.push(`signed API error: ${error.message}`)
        }
      } else {
        stages.push('signing SDK config not found in page')
      }
      try {
        const embed = await fetch(`https://www.tiktok.com/embed/@${encodeURIComponent(username)}`, { headers: { 'user-agent': UA } })
        const embedHtml = await embed.text()
        const embedResult = parseHtmlProfile(embedHtml, username)
        if (embedResult.profile) {
          await ctx.reply(formatProfile(embedResult.profile))
          return
        }
        stages.push(`embed HTTP ${embed.status}, ${embedHtml.length} bytes, ${embedResult.scripts} JSON scripts`)
      } catch (error) {
        stages.push(`embed error: ${error.message}`)
      }
      await ctx.reply(`TikTok account @${username} not found. ${stages.join(' | ')}`)
    } catch (error) {
      await ctx.reply(`TikTok stalk failed: ${error.message}`)
    }
  }
}
