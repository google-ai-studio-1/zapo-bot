import { createHash, randomUUID } from 'node:crypto'

const ENDPOINT_LEAFS = {
  multiGetTemplates: 'multi_get_templates',
  getTemplateDetail: 'get_template_detail',
  uploadSign: 'upload_sign',
  prepareUploadCloud: 'prepare_upload_cloud',
  createCloudAsset: 'create_cloud_asset',
  deleteAssets: 'asset/delete',
  saveVideoDraft: 'video_draft/save',
  getUserWorkspaces: 'get_user_workspaces',
  getUserInfo: 'web/user_info',
  createRenderTask: 'render_task/create',
  getRenderTask: 'render_task/batch_get'
}

function originOf(value) {
  if (!value) return null
  try { return new URL(value).origin } catch { return null }
}

function configOrigin(options = {}) {
  return originOf(options.origin) ?? originOf(options.template?.origin) ?? originOf(options.session?.origin) ?? null
}

export function parseConfigHtml(html) {
  const found = {}
  const wanted = { apihost: 'apiHost', appversion: 'appVersion', sdkversion: 'sdkVersion', appid: 'appId', aid: 'appId', channel: 'channel', region: 'region' }
  const visit = (node) => {
    if (!node || typeof node !== 'object') return
    for (const [key, value] of Object.entries(node)) {
      const name = wanted[key.toLowerCase().replace(/[^a-z]/g, '')]
      if (name && (typeof value === 'string' || typeof value === 'number')) {
        if (name === 'apiHost') {
          if (String(value).includes('edit')) found[name] = value
          else found[name] ??= value
        } else if (found[name] === undefined) found[name] = value
      }
      visit(value)
    }
  }
  for (const match of String(html).matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { visit(JSON.parse(match[1].trim())) } catch {}
  }
  for (const match of String(html).matchAll(/([A-Z][A-Z0-9_]*):([^;<]+);/g)) {
    const name = wanted[match[1].toLowerCase().replace(/[^a-z]/g, '').replace(/^gtw/, '')]
    if (name && found[name] === undefined) found[name] = match[2].trim()
  }
  return found
}

function pageLinks(html, base) {
  const links = []
  for (const match of String(html).matchAll(/href="([^"]+)"/gi)) {
    try {
      const url = new URL(match[1].replace(/&amp;/g, '&'), base)
      if (url.origin === new URL(base).origin) links.push(url)
    } catch {}
  }
  return links
}

function scriptUrls(html, base) {
  const urls = []
  for (const match of String(html).matchAll(/<script[^>]+src="([^"]+)"/gi)) {
    try { urls.push(new URL(match[1], base).href) } catch {}
  }
  return [...new Set(urls)]
}

export function scanBundle(text, config) {
  for (const match of String(text).matchAll(/["'`](\/[a-z0-9_][a-z0-9_\/-]*)["'`]/gi)) {
    const path = match[1]
    for (const [name, leaf] of Object.entries(ENDPOINT_LEAFS)) {
      if (!config.endpoints[name] && (path === `/${leaf}` || path.endsWith(`/${leaf}`))) config.endpoints[name] = path
    }
  }
  const sign = String(text).match(/([0-9a-f]{4})\|[^`]*?slice\(-(\d+)\)[^`]*?\|([0-9a-f]{4})`/)
  if (sign && !config.sign) config.sign = { prefix: sign[1], suffix: sign[3], slice: Number(sign[2]) }
  if (config.sign) {
    config.sign.pf ??= String(text).match(/pf:"([^"]+)"/)?.[1]
    config.sign.tdid ??= String(text).match(/tdid:"([^"]+)"/)?.[1]
  }
  for (const match of String(text).matchAll(/\{(\d{3,4}:"(?:[0-9]+p|2k|4k)"(?:,\d{3,4}:"(?:[0-9]+p|2k|4k)")+)\}/g)) {
    const entries = [...match[1].matchAll(/(\d{3,4}):"([0-9]+p|2k|4k)"/g)]
    if (entries.length > Object.keys(config.definitions).length) {
      config.definitions = Object.fromEntries(entries.map((entry) => [entry[1], entry[2]]))
    }
  }
  if (!Object.keys(config.definitions).length) {
    for (const match of String(text).matchAll(/(\d{3,4})\s*:\s*"([0-9]+p|2k|4k)"/g)) {
      config.definitions[match[1]] = match[2]
    }
  }
  config.apiHosts ??= []
  for (const match of String(text).matchAll(/https:\/\/[a-z0-9.-]*edit[a-z0-9.-]*\.[a-z]+/gi)) {
    if (!config.apiHosts.includes(match[0])) config.apiHosts.push(match[0])
  }
  if (!config.apiHost) config.apiHost = config.apiHosts[0]
  return config
}

function configComplete(config) {
  return Boolean(config.apiHost && config.appVersion && config.sdkVersion && config.sign?.pf && config.sign?.tdid &&
    Object.keys(config.definitions).length > 1 &&
    Object.keys(ENDPOINT_LEAFS).every((name) => config.endpoints[name]))
}

async function fetchText(url, fetchImpl, session) {
  const cookie = cookieHeader(session)
  const response = await fetchImpl(url, { headers: { accept: 'text/html', ...(cookie ? { cookie } : {}) }, redirect: 'follow' })
  if (!response.ok) throw new Error(`CapCut page ${url} failed with status ${response.status}`)
  return { text: await response.text(), url: response.url || url }
}

async function findEditorPage(origin, fetchImpl, session) {
  const queue = [origin]
  const visited = new Set()
  while (queue.length) {
    const url = queue.shift()
    if (visited.has(url)) continue
    visited.add(url)
    const page = await fetchText(url, fetchImpl, session)
    const segments = new URL(page.url).pathname.split('/').filter(Boolean)
    if (segments.includes('editor') && parseConfigHtml(page.text).appVersion) return page
    for (const link of pageLinks(page.text, page.url)) {
      const parts = link.pathname.split('/').filter(Boolean)
      if (parts.includes('editor')) queue.unshift(link.href)
      else if (parts.some((part) => part.includes('editor'))) queue.push(link.href)
    }
  }
  throw new Error('CapCut editor page not found from site links')
}

export async function discoverCapcutConfig(origin, fetchImpl = fetch, session) {
  const base = originOf(origin)
  if (!base) throw new Error('CapCut template link origin is required to discover live config')
  const page = await findEditorPage(base, fetchImpl, session)
  const config = { origin: base, editorUrl: page.url, endpoints: {}, definitions: {}, apiHosts: [], ...parseConfigHtml(page.text) }
  const controller = new AbortController()
  await Promise.allSettled(scriptUrls(page.text, page.url).map(async (url) => {
    try {
      scanBundle(await (await fetchImpl(url, { signal: controller.signal })).text(), config)
      if (configComplete(config)) controller.abort()
    } catch {}
  }))
  const prefixes = Object.values(config.endpoints)
    .map((path) => path.match(/^\/[a-z]+\/v\d+/)?.[0]).filter(Boolean)
  const modal = prefixes.sort((a, b) =>
    prefixes.filter((item) => item === b).length - prefixes.filter((item) => item === a).length)[0]
  if (modal) {
    for (const [name, path] of Object.entries(config.endpoints)) {
      if (!/^\/[a-z]+\/v\d+\//.test(path)) config.endpoints[name] = modal + path
    }
  }
  if (!configComplete(config)) {
    const missing = Object.keys(ENDPOINT_LEAFS).filter((name) => !config.endpoints[name])
    throw new Error(`CapCut live config incomplete: apiHost=${Boolean(config.apiHost)} appVersion=${Boolean(config.appVersion)} sdkVersion=${Boolean(config.sdkVersion)} sign=${Boolean(config.sign)} definitions=${Object.keys(config.definitions).length} missingEndpoints=${missing.join(',')}`)
  }
  return config
}

export function extractTemplateId(text) {
  const runs = String(text ?? '').match(/\d+/g) ?? []
  const longest = runs.sort((a, b) => b.length - a.length)[0]
  return longest && longest.length > String(Date.now()).length - 3 ? longest : null
}

function walk(value, visit) {
  if (!value || typeof value !== 'object') return
  visit(value)
  for (const child of Object.values(value)) walk(child, visit)
}

export function parseTemplatePage(html, templateId) {
  const scripts = [...String(html).matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1])
  let best = null
  for (const script of scripts) {
    const start = script.indexOf('{')
    if (start < 0) continue
    let data
    try { data = JSON.parse(script.slice(start)) } catch { continue }
    walk(data, (node) => {
      const id = String(node.templateId ?? node.template_id ?? '')
      const clips = node.segmentAmount ?? node.clip_count ?? node.clips_count ?? node.slot_count ?? node.slots ?? node.clips
      const count = Array.isArray(clips) ? clips.length : Number(clips)
      if (!Number.isInteger(count) || count <= 0) return
      if (templateId && id && id !== templateId) return
      const candidate = {
        id: id || templateId,
        title: typeof node.title === 'string' ? node.title : undefined,
        slotCount: count,
        slots: Array.isArray(clips)
          ? clips.map((clip) => {
              const type = String(clip?.material_type ?? clip?.type ?? '').toLowerCase()
              return type.includes('photo') || type.includes('image') ? 'photo' : type.includes('video') ? 'video' : 'any'
            })
          : Array.from({ length: count }, () => 'any'),
        width: Number(node.videoWidth ?? node.width) || undefined,
        height: Number(node.videoHeight ?? node.height) || undefined,
        durationMs: Number(node.templateDuration ?? node.duration_ms ?? node.duration) || undefined
      }
      if (!best || id === templateId) best = candidate
    })
  }
  if (best) return best
  const text = String(html).replace(/<[^>]+>/g, ' ')
  const clipMatch = text.match(/(\d+)\s+clips?\b/i)
  if (!clipMatch) return null
  const count = Number(clipMatch[1])
  return { id: templateId, slotCount: count, slots: Array.from({ length: count }, () => 'any') }
}

export async function fetchTemplate(input, fetchImpl = fetch) {
  const text = String(input ?? '').trim()
  let templateId = extractTemplateId(text)
  const origin = originOf(text)
  let pageResponse = null
  let pageHtml = null
  if (!templateId && origin) {
    pageResponse = await fetchImpl(text, { redirect: 'follow' })
    if (!pageResponse.ok) throw new Error(`CapCut template page failed with status ${pageResponse.status}`)
    templateId = extractTemplateId(pageResponse.url || text)
    if (!templateId) {
      pageHtml = await pageResponse.text()
      templateId = parseTemplatePage(pageHtml, null)?.id ?? null
    }
  }
  if (templateId && origin) {
    try {
      const config = await discoverCapcutConfig(origin, fetchImpl)
      const data = await capcutApi('multiGetTemplates', {
        biz_id: null, id: [templateId], enter_from: 'template_editor',
        sdk_version: config.sdkVersion, cc_web_version: 1
      }, { fetchImpl, config })
      const item = data?.templates?.[0]
      if (item) {
        let fragments = []
        try { fragments = JSON.parse(item.extra || '{}').fragments ?? [] } catch {}
        const slots = fragments.map((fragment) => {
          const types = fragment.gameplay_resource_types ?? []
          return types.includes('photo') && !types.includes('video') ? 'photo'
            : types.includes('video') && !types.includes('photo') ? 'video' : 'any'
        })
        const template = {
          id: templateId, origin, title: item.title, templateUrl: item.template_url,
          slotCount: slots.length || item.fragment_count,
          slots: slots.length ? slots : Array.from({ length: item.fragment_count }, () => 'any'),
          materialIds: fragments.map((fragment) => fragment.material_id),
          definitions: config.definitions,
          durationMs: item.duration
        }
        if (template.templateUrl) {
          try {
            const zipResponse = await fetchImpl(template.templateUrl)
            if (zipResponse.ok) {
              const entry = unzipEntries(Buffer.from(await zipResponse.arrayBuffer())).find((item) => item.name.endsWith('template.json'))
              const canvas = entry ? JSON.parse(entry.data.toString('utf8')).canvas_config : null
              if (canvas?.width && canvas?.height) { template.width = canvas.width; template.height = canvas.height }
            }
          } catch {}
        }
        return template
      }
    } catch {}
  }
  if (!origin) throw new Error('Send the full CapCut template link so live config can be discovered from its origin')
  const response = pageResponse ?? await fetchImpl(text, { redirect: 'follow' })
  if (!response.ok) throw new Error(`CapCut template page failed with status ${response.status}`)
  const template = parseTemplatePage(pageHtml ?? await response.text(), extractTemplateId(response.url || text))
  if (!template) throw new Error('CapCut did not return template slots for that link')
  return { ...template, origin }
}

export function signHeaders(path, config, nowMs = Date.now()) {
  const deviceTime = Math.floor(nowMs / 1000)
  const sign = createHash('md5')
    .update(`${config.sign.prefix}|${path.slice(-config.sign.slice)}|${config.sign.pf}|${config.appVersion}|${deviceTime}|${config.sign.tdid}|${config.sign.suffix}`)
    .digest('hex')
  return { sign, 'device-time': String(deviceTime), 'sign-ver': '1', pf: config.sign.pf, appvr: config.appVersion, tdid: config.sign.tdid, ...(config.channel ? { loc: config.channel } : {}), 'app-sdk-version': config.sdkVersion }
}

export function cookieHeader(session) {
  if (!session) return undefined
  if (typeof session.cookie === 'string' && session.cookie) return session.cookie
  if (Array.isArray(session.cookies)) {
    const pairs = session.cookies
      .filter((cookie) => cookie?.name && cookie?.value)
      .map((cookie) => `${cookie.name}=${cookie.value}`)
    return pairs.length ? pairs.join('; ') : undefined
  }
  if (session.cookies && typeof session.cookies === 'object') {
    const pairs = Object.entries(session.cookies).map(([name, value]) => `${name}=${value}`)
    return pairs.length ? pairs.join('; ') : undefined
  }
  return undefined
}

export async function capcutApi(endpoint, body, options = {}) {
  const { session, fetchImpl = fetch } = options
  let config = options.config ?? await discoverCapcutConfig(configOrigin(options), fetchImpl, session)
  const attempt = async (cfg, host = cfg.apiHost) => {
    const path = cfg.endpoints[endpoint] ?? endpoint
    const cookie = cookieHeader(session)
    const response = await fetchImpl(`${host}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        connection: 'close',
        origin: cfg.origin,
        referer: cfg.editorUrl,
        ...signHeaders(path, cfg),
        ...(cookie ? { cookie } : {})
      },
      body: JSON.stringify(body ?? {})
    })
    if (!response.ok) throw new Error(`CapCut API ${path} failed with status ${response.status}`)
    const data = await response.json()
    if (String(data.ret) !== '0') {
      throw new Error(`CapCut API ${path} error ${data.ret}: ${data.errmsg || 'unknown error'}`)
    }
    return data.data
  }
  try {
    return await attempt(config)
  } catch (error) {
    for (const host of config.apiHosts ?? []) {
      if (host === config.apiHost) continue
      try {
        const result = await attempt(config, host)
        config.apiHost = host
        return result
      } catch {}
    }
    if (options.config) throw error
    const fresh = await discoverCapcutConfig(config.origin, fetchImpl, session)
    if (JSON.stringify(fresh) === JSON.stringify(config)) throw error
    return attempt(fresh)
  }
}

export function getTemplateDetail(templateId, options = {}) {
  return capcutApi('getTemplateDetail', {
    sdk_version: options.config?.sdkVersion,
    enter_from: 'feed',
    app_version: options.config?.appVersion,
    lang: options.lang ?? 'en',
    region: options.region ?? '',
    template_id: String(templateId),
    need_draft: true,
    ...(options.workspaceId ? { work_space_id: options.workspaceId } : {})
  }, options)
}

export function getUploadSign(biz, options = {}) {
  return capcutApi('uploadSign', { key_version: 'v5', biz }, options)
}

export function definitionFor(width, height, definitions) {
  const shorter = Math.min(width, height)
  const values = Object.keys(definitions).map(Number).sort((a, b) => a - b)
  const value = values.filter((item) => item <= shorter).pop() ?? values[0]
  return definitions[value]
}

export function renderTaskBody({ template, draft, setting, draftId, packageId, workspaceId, assets, user, config }) {
  const width = setting?.width ?? template.width ?? draft.canvas_config?.width
  const height = setting?.height ?? template.height ?? draft.canvas_config?.height
  return {
    format: 'mp4',
    video_name: template.title ?? 'CapCut template',
    definition: setting?.definition ?? definitionFor(width, height, config.definitions),
    fps: draft.fps ?? 30,
    quality: 1,
    draft_id: String(draftId),
    package_id: String(packageId),
    video_id: randomUUID(),
    extra: JSON.stringify({ filmGeneratedBy: String(draftId), uploadSource: { owner: String(user?.uid ?? user?.user_id ?? ''), platform: 'browser', systemVersion: 'Mozilla/5.0', appVersion: config.appVersion, createTime: Date.now() }, packageType: draft.type ?? 0, packageTransferedFrom: draft.transferedFrom ?? 0, packageScriptInfo: draft.scriptInfo ?? {}, packageSmartToolsInfo: draft.smartToolsInfo ?? {}, templateId: template.id, videoTypeList: '' }),
    width,
    height,
    uid: String(user?.uid ?? user?.user_id ?? user?.user_info?.user_id ?? user?.user_info?.uid ?? ''),
    is_unify_task: false,
    duration: draft.duration ? draft.duration / 1000000 : template.durationMs / 1000,
    app_version: config.appVersion,
    app_id: config.appId,
    sdk_version: config.sdkVersion,
    custom_info: JSON.stringify({ params: { template_id: template.id, save_time: 0, is_unify_task: false } }),
    from_workspace_id: String(workspaceId),
    to_workspace_id: String(workspaceId),
    type: 3,
    force_export: false,
    region: user?.region ?? user?.user_info?.region ?? config.region ?? '',
    local_path_to_md5: Object.fromEntries((assets ?? []).filter((asset) => asset.md5).map((asset) => [asset.source_path, asset.md5])),
    extra_render_config: JSON.stringify({ global_setting: { enable_rtl_text_render: true, directionLevel: 0, effectAbBoolConfig: {}, effectAbIntConfig: {}, effectAbFloatConfig: {}, effectAbStringConfig: {} } }),
    cc_web_version: 1,
    enable_cover: false
  }
}

export function createRenderTask(task, options = {}) {
  return capcutApi('createRenderTask', {
    ...task,
    submit_id: `${Date.now()}_${Math.random()}`
  }, options)
}

export async function getRenderTask(taskId, options = {}) {
  const data = await capcutApi('getRenderTask', {
    task_ids: [taskId],
    need_task_info: true,
    need_media_info: true,
    task_id_to_render_type: { [taskId]: 0 }
  }, options)
  return data?.render_task?.[taskId] ?? null
}

export function renderDownloadUrl(task) {
  return task?.render_task_media_meta?.VideoMeta?.Asset?.AssetMeta?.DownLoadUrl || null
}

export function exportSettings(template) {
  const width = template.width
  const height = template.height
  const definitions = Object.entries(template.definitions ?? {})
    .map(([value, label]) => ({ value: Number(value), label }))
    .filter((item) => item.value > 0)
    .sort((a, b) => a.value - b.value)
  if (width && height && definitions.length > 1) {
    const shorter = Math.min(width, height)
    const even = (value) => Math.max(2, Math.round(value / 2) * 2)
    return definitions.map(({ value, label }) => {
      const scaledWidth = even(width * value / shorter)
      const scaledHeight = even(height * value / shorter)
      return {
        id: label,
        label: `${label} (${scaledWidth}x${scaledHeight})`,
        width: scaledWidth,
        height: scaledHeight,
        definition: label
      }
    })
  }
  const settings = []
  if (width && height) {
    settings.push({ id: 'original', label: `Original ${width}x${height}`, width, height })
    settings.push({ id: 'half', label: `${Math.round(width / 2)}x${Math.round(height / 2)}`, width: Math.round(width / 2), height: Math.round(height / 2) })
  } else {
    settings.push({ id: 'original', label: 'Original template size' })
  }
  return settings
}

export function getUserWorkspaces(options = {}) {
  return capcutApi('getUserWorkspaces', { cursor: '', count: 20, need_convert_workspace: true }, options)
}

export function getUserInfo(options = {}) {
  return capcutApi('getUserInfo', {}, options)
}

import { inflateRawSync } from 'node:zlib'
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'

export function parseCookieFile(text) {
  const trimmed = String(text ?? '').trim()
  if (trimmed.startsWith('{')) {
    const data = JSON.parse(trimmed)
    const cookie = cookieHeader(data)
    if (!cookie) throw new Error('JSON session has no cookies')
    return { cookie, ...(data.origin ? { origin: data.origin } : {}) }
  }
  const pairs = []
  let domain
  for (const line of trimmed.split(/\r?\n/)) {
    const clean = line.replace(/^#HttpOnly_/, '')
    if (!clean || clean.startsWith('#')) continue
    const fields = clean.split('\t')
    if (fields.length >= 7 && fields[5] && fields[6]) {
      pairs.push(`${fields[5]}=${fields[6]}`)
      domain ??= fields[0].replace(/^\./, '')
    } else if (/^[^=;\s]+=[^;]+$/.test(clean.trim())) pairs.push(clean.trim())
  }
  if (!pairs.length) throw new Error('No cookies found in that file')
  return { cookie: pairs.join('; '), ...(domain ? { origin: `https://${domain}` } : {}) }
}

export function unzipEntries(buffer) {
  const entries = []
  let offset = 0
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8)
    const compressedSize = buffer.readUInt32LE(offset + 18)
    const nameLength = buffer.readUInt16LE(offset + 26)
    const extraLength = buffer.readUInt16LE(offset + 28)
    const name = buffer.subarray(offset + 30, offset + 30 + nameLength).toString('utf8')
    const start = offset + 30 + nameLength + extraLength
    const compressed = buffer.subarray(start, start + compressedSize)
    const data = method === 8 ? inflateRawSync(compressed) : Buffer.from(compressed)
    entries.push({ name: name.replace(/^\//, ''), data })
    offset = start + compressedSize
  }
  if (!entries.length) throw new Error('Template download is not a readable zip')
  return entries
}

export function buildDraft(templateJson, template, savedFiles, draftId) {
  const draft = JSON.parse(JSON.stringify(templateJson))
  const assets = []
  const videos = draft.materials?.videos ?? []
  template.materialIds.forEach((materialId, index) => {
    const file = savedFiles[index]
    if (!file) throw new Error(`Missing saved file for slot ${index + 1}`)
    const material = videos.find((item) => item.id === materialId)
    if (!material) throw new Error(`Template slot ${index + 1} material not found in draft`)
    const sourcePath = `materials/${file.kind}/${basename(file.filePath)}`
    material.path = sourcePath
    material.material_name = basename(file.filePath)
    material.type = file.kind
    const mutable = draft.mutable_config?.mutable_materials?.find((item) => item.id === materialId)
    if (mutable) mutable.is_user_modified = true
    assets.push({ ...file, sourcePath })
  })
  draft.id = draftId ?? draft.id ?? template.id
  return { draft, assets }
}

export function packageAssets(entries, userAssets) {
  const byPath = new Map()
  for (const entry of entries) {
    if (entry.name === 'template.json' || entry.name.endsWith('/')) continue
    byPath.set(entry.name, { data: entry.data, source_path: entry.name })
  }
  for (const asset of userAssets) byPath.set(asset.sourcePath, { filePath: asset.filePath, source_path: asset.sourcePath })
  return [...byPath.values()].map((asset) => ({
    ...asset,
    md5: asset.data ? createHash('md5').update(asset.data).digest('hex') : undefined,
    size: asset.data?.length
  }))
}

export function assetFileType(sourcePath, data) {
  if (data?.length >= 12) {
    const head = data.subarray(0, 12)
    const ascii = head.toString('latin1')
    if (head[0] === 0xff && head[1] === 0xd8) return 'image'
    if (ascii.startsWith('\x89PNG') || ascii.startsWith('GIF8') || (ascii.startsWith('RIFF') && ascii.slice(8) === 'WEBP')) return 'image'
    if (ascii.slice(4, 8) === 'ftyp') return 'video'
    if (ascii.startsWith('ID3') || ascii.startsWith('OggS') || (ascii.startsWith('RIFF') && ascii.slice(8) === 'WAVE')) return 'audio'
    if (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) return 'audio'
  }
  const segments = String(sourcePath).split('/')
  if (segments.includes('audio')) return 'audio'
  if (segments.includes('photo') || segments.includes('image')) return 'image'
  if (segments.includes('video')) return 'video'
  return 'object'
}

export async function prepareUpload(asset, options = {}) {
  return capcutApi('prepareUploadCloud', {
    workspace_id: options.workspaceId,
    space_id: '0',
    md5: asset.md5,
    size: asset.size,
    file_type: assetFileType(asset.source_path, asset.data),
    is_web_user: true
  }, options)
}

export async function getUploadToken(options = {}) {
  return capcutApi('prepareUploadCloud', {
    space_id: '0',
    workspace_id: options.workspaceId,
    is_web_user: true
  }, options)
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

export function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0')
}

import { createHmac } from 'node:crypto'

export function aws4Headers({ method, url, body, sts, service = 'vod', region = 'i18n', now = new Date() }) {
  const parsed = new URL(url)
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const dateStamp = amzDate.slice(0, 8)
  const headers = {
    host: parsed.host,
    'x-amz-date': amzDate,
    ...(sts.session_token ? { 'x-amz-security-token': sts.session_token } : {}),
    ...(body ? { 'x-amz-content-sha256': createHash('sha256').update(body).digest('hex') } : {})
  }
  const signedHeaders = Object.keys(headers).sort().join(';')
  const canonicalHeaders = Object.keys(headers).sort().map((key) => `${key}:${headers[key]}\n`).join('')
  const canonicalQuery = [...parsed.searchParams.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&')
  const payloadHash = createHash('sha256').update(body ?? '').digest('hex')
  const canonicalRequest = [method, parsed.pathname || '/', canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join('\n')
  const scope = `${dateStamp}/${region}/${service}/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonicalRequest).digest('hex')].join('\n')
  let key = Buffer.from(`AWS4${sts.secret_access_key}`)
  for (const part of [dateStamp, region, service, 'aws4_request']) key = createHmac('sha256', key).update(part).digest()
  const signature = createHmac('sha256', key).update(stringToSign).digest('hex')
  return {
    'x-amz-date': amzDate,
    ...(sts.session_token ? { 'x-amz-security-token': sts.session_token } : {}),
    ...(body ? { 'x-amz-content-sha256': headers['x-amz-content-sha256'] } : {}),
    authorization: `AWS4-HMAC-SHA256 Credential=${sts.access_key_id}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  }
}

async function vodApi(token, action, params, body, fetchImpl) {
  const host = token.upload_domain.includes('://') ? token.upload_domain : `https://${token.upload_domain}`
  const query = new URLSearchParams({ Action: action, Version: '2020-11-19', SpaceName: token.service_id, ...params })
  const url = `${host}/?${query}`
  const method = body ? 'POST' : 'GET'
  const payload = body ? JSON.stringify(body) : undefined
  const response = await fetchImpl(url, {
    method,
    headers: {
      ...aws4Headers({ method, url, body: payload, sts: token.security_token }),
      ...(payload ? { 'content-type': 'application/json' } : {})
    },
    body: payload
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || data?.ResponseMetadata?.Error) {
    const error = data?.ResponseMetadata?.Error
    throw new Error(`CapCut ${action} failed: ${error ? `${error.Code} ${error.Message}` : `status ${response.status}`}`)
  }
  return data.Result
}

function connectionClosed(error) {
  const cause = error?.cause ?? error
  return cause?.code === 'UND_ERR_SOCKET' || cause?.code === 'ECONNRESET' ||
    /other side closed|socket hang up/i.test(String(cause?.message ?? error?.message ?? ''))
}

async function fetchUploadPhase(fetchImpl, url, init) {
  for (;;) {
    try {
      return await fetchImpl(url, { ...init, headers: { ...init.headers, connection: 'close' } })
    } catch (error) {
      if (!connectionClosed(error)) throw error
    }
  }
}

async function tosUpload(node, data, userId, fetchImpl) {
  const store = node.StoreInfos[0]
  const base = `https://${node.UploadHost}/upload/v1/${store.StoreUri}`
  const headers = { authorization: store.Auth, 'x-storage-u': encodeURIComponent(userId ?? ''), ...(node.UploadHeader ?? {}) }
  const init = await fetchUploadPhase(fetchImpl, `${base}?uploadmode=part&phase=init`, { method: 'POST', headers })
  const initData = await init.json().catch(() => null)
  const uploadId = initData?.data?.uploadid
  if (!init.ok || initData?.code !== 2000 || !uploadId) {
    throw new Error(`CapCut TOS init failed: ${initData?.message ?? `status ${init.status}`}`)
  }
  const sliceSize = node.AdvanceOption?.SliceSize > 0 ? node.AdvanceOption.SliceSize : data.length
  const parts = []
  for (let offset = 0; offset < data.length; offset += sliceSize) {
    const slice = data.subarray(offset, Math.min(offset + sliceSize, data.length))
    const partNumber = parts.length + 1
    const crc = crc32(slice)
    const response = await fetchUploadPhase(fetchImpl, `${base}?uploadid=${uploadId}&part_number=${partNumber}&phase=transfer`, {
      method: 'POST',
      headers: {
        ...headers,
        'content-type': 'application/octet-stream',
        'content-crc32': crc,
        'content-disposition': `attachment; filename=${encodeURIComponent(store.StoreUri)}`
      },
      body: slice
    })
    const result = await response.json().catch(() => null)
    if (!response.ok || (result && result.code !== 2000)) {
      throw new Error(`CapCut TOS transfer part ${partNumber} failed: ${result?.message ?? `status ${response.status}`}`)
    }
    if (result?.data?.crc32 && result.data.crc32 !== crc) {
      throw new Error(`CapCut TOS transfer part ${partNumber} crc32 mismatch`)
    }
    parts.push(`${partNumber}:${crc}`)
  }
  const finish = await fetchUploadPhase(fetchImpl, `${base}?uploadid=${uploadId}&phase=finish&uploadmode=part`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'text/plain;charset=UTF-8' },
    body: parts.join(',')
  })
  const finishData = await finish.json().catch(() => null)
  if (!finish.ok || (finishData && finishData.code !== 2000 && finishData.code !== 4024)) {
    throw new Error(`CapCut TOS finish failed: ${finishData?.message ?? `status ${finish.status}`}`)
  }
}


export function responseKeys(value, prefix = '', out = []) {
  if (!value || typeof value !== 'object') return out
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key
    out.push(path)
    if (child && typeof child === 'object') responseKeys(child, path, out)
  }
  return out
}

export function parseCommitUpload(committed, fallbackUri) {
  let uri
  let vid
  walk(committed, (node) => {
    uri ??= node.Uri ?? node.uri ?? node.VideoMeta?.Uri ?? node.ObjectMeta?.Uri ?? node.ImageMeta?.Uri
    vid ??= node.Vid ?? node.vid
  })
  return { uri: uri ?? fallbackUri, vid }
}

export async function uploadAsset(asset, options = {}) {
  const data = asset.data ?? await readFile(asset.filePath)
  asset.data = data
  asset.md5 = createHash('md5').update(data).digest('hex')
  asset.size = data.length
  const fetchImpl = options.fetchImpl ?? fetch
  const prepared = await prepareUpload(asset, options)
  if (prepared.state === 4) throw new Error('CapCut prepare_upload_cloud state 4: prepare failed')
  let uploadedMeta = null
  if (prepared.state !== 0) {
    const token = prepared.security_token ? prepared : await getUploadToken(options)
    if (!token.security_token || !token.service_id || !token.upload_domain) {
      throw new Error('CapCut prepare_upload_cloud returned no STS upload token')
    }
    asset.data = data
    const fileType = assetFileType(asset.source_path, data)
    const apply = await vodApi(token, 'ApplyUploadInner', {
      FileType: fileType === 'video' || fileType === 'audio' ? 'video' : 'object',
      IsInner: '1',
      FileSize: String(data.length)
    }, null, fetchImpl)
    const node = apply?.InnerUploadAddress?.UploadNodes?.[0]
    if (!node?.StoreInfos?.[0]) throw new Error('CapCut ApplyUploadInner returned no upload node')
    await tosUpload(node, data, token.everphoto_user_id ?? prepared.everphoto_user_id, fetchImpl)
    const committed = await vodApi(token, 'CommitUploadInner', {}, {
      SessionKey: node.SessionKey,
      Functions: fileType === 'video' || fileType === 'audio' ? [{ Name: 'GetMeta' }] : []
    }, fetchImpl)
    uploadedMeta = parseCommitUpload(committed, node.StoreInfos[0].StoreUri)
    if (!uploadedMeta.uri && !uploadedMeta.vid) {
      throw new Error(`CapCut CommitUploadInner returned no uri/vid; response keys: ${responseKeys(committed).join(', ') || '(empty)'}`)
    }
  }
  const created = await capcutApi('createCloudAsset', {
    everphoto_id: prepared.everphoto_user_id,
    asset: {
      ...(uploadedMeta?.uri ? { uri: uploadedMeta.uri } : {}),
      size: asset.size,
      workspace_id: options.workspaceId,
      filename: basename(asset.source_path),
      upload_id: prepared.upload_id,
      if_image_async_resize: true,
      space_id: '0',
      file_type: assetFileType(asset.source_path, data),
      meta: JSON.stringify(uploadedMeta?.vid ? { vid: uploadedMeta.vid } : {}),
      md5: asset.md5
    },
    is_web_user: true
  }, options)
  return {
    md5: asset.md5,
    size: asset.size,
    source_path: asset.source_path,
    asset_id: created?.cloud_asset?.asset_id ?? created?.asset_id ?? created?.id ?? null,
    meta: JSON.stringify({ visible: true })
  }
}

export function cloudDraftMeta({ draftId, template, draft, assets, user, config, now = Date.now() }) {
  const source = {
    owner: String(user?.uid ?? user?.user_id ?? user?.user_info?.user_id ?? user?.user_info?.uid ?? ''),
    platform: 'browser',
    systemVersion: '',
    appVersion: config?.appVersion,
    createTime: now,
    commitId: randomUUID()
  }
  return {
    uploadSource: source,
    createSource: { ...source },
    draft: {
      id: String(draftId),
      name: template.title ?? 'CapCut template',
      type: 1,
      duration: template.durationMs ?? Math.round((draft.duration ?? 0) / 1000),
      updateTime: now,
      size: assets.reduce((sum, asset) => sum + (asset.size ?? 0), JSON.stringify(draft).length),
      version: draft.version ?? '',
      platformSupport: 'browser',
      isMainTrackEmpty: false,
      isScriptTemplate: false,
      isBusiness: false,
      itemType: 0,
      renderIndexTrackMode: false,
      createScenario: '',
      transferedFrom: 0,
      templateId: String(template.id),
      segmentCount: template.slotCount ?? template.materialIds?.length ?? 0
    }
  }
}

export function saveVideoDraft({ workspaceId, draftId, draft, template, assets, user }, options = {}) {
  return capcutApi('saveVideoDraft', {
    workspace_id: workspaceId,
    package_type: 2,
    package_key: String(draftId),
    base_package_id: '0',
    template_data: JSON.stringify(draft),
    template_meta: JSON.stringify(cloudDraftMeta({ draftId, template, draft, assets, user, config: options.config })),
    is_cover_change: false,
    cover_image_content: '',
    package_assets: assets.map((asset) => ({
      md5: asset.md5,
      size: asset.size,
      source_path: asset.source_path,
      ...(asset.package_meta ? { meta: JSON.stringify(asset.package_meta) } : {})
    })),
    render_mutable_list: [],
    render_segment_list: [],
    device_id: (cookieHeader(options.session) ?? '').match(/(?:^|;\s*)_tea_web_id=([^;]+)/)?.[1] ?? ''
  }, options)
}

export async function waitForRenderTask(taskId, options = {}) {
  let lastStatus
  for (;;) {
    const task = await getRenderTask(taskId, options)
    if (!task || task.status === undefined) throw new Error('CapCut render task returned no status')
    if (task.status !== lastStatus) {
      lastStatus = task.status
      options.onProgress?.(`Render status ${task.status}`)
    }
    if (task.status !== 0) return task
    await new Promise((resolve) => setImmediate(resolve))
  }
}

export function deleteWorkspaceAssets(workspaceId, assetIds, options = {}) {
  const ids = [...new Set(assetIds.filter(Boolean).map(String))]
  if (!workspaceId || !ids.length) return Promise.resolve(null)
  return capcutApi('deleteAssets', { workspace_id: workspaceId, asset_ids: ids }, options)
}

export async function exportTemplate({ template, savedFiles, setting, session, fetchImpl = fetch, onProgress }) {
  if (!template.templateUrl) throw new Error('Template has no template_url to build a draft from')
  const config = await discoverCapcutConfig(template.origin ?? session?.origin, fetchImpl, session)
  let workspaceId = null
  const assetIds = []
  let cleaned = false
  const cleanup = async () => {
    if (cleaned) return
    cleaned = true
    if (!workspaceId || !assetIds.length) return
    try {
      onProgress?.('Cleaning workspace')
      await deleteWorkspaceAssets(workspaceId, assetIds, { session, fetchImpl, config })
      onProgress?.('Workspace cleaned')
    } catch (error) {
      onProgress?.(`Workspace cleanup failed: ${error.message}`)
    }
  }
  try {
    const zipResponse = await fetchImpl(template.templateUrl)
    if (!zipResponse.ok) throw new Error(`Template zip download failed with status ${zipResponse.status}`)
    const entries = unzipEntries(Buffer.from(await zipResponse.arrayBuffer()))
    const templateEntry = entries.find((entry) => entry.name.endsWith('template.json'))
    if (!templateEntry) throw new Error('Template zip has no template.json')
    const draftId = `${Date.now()}${Math.floor(Math.random() * 100000)}`
    const { draft, assets: userAssets } = buildDraft(JSON.parse(templateEntry.data.toString('utf8')), template, savedFiles, draftId)
    const workspaces = await getUserWorkspaces({ session, fetchImpl, config })
    const workspace = workspaces?.workspace_infos?.[0] ?? workspaces?.workspaces?.[0] ?? workspaces?.list?.[0] ?? workspaces?.[0]
    workspaceId = workspace?.workspace_id ?? workspace?.id ?? session.workspace_id ?? session.workspaceId
    if (!workspaceId) throw new Error('CapCut session has no workspace')
    const assets = []
    for (const asset of packageAssets(entries, userAssets)) {
      onProgress?.(`Uploading ${asset.source_path}`)
      const uploaded = await uploadAsset(asset, { session, fetchImpl, workspaceId, config })
      if (uploaded.asset_id) assetIds.push(uploaded.asset_id)
      assets.push(uploaded)
    }
    const user = await getUserInfo({ session, fetchImpl, config }).catch(() => null)
    const saved = await saveVideoDraft({ workspaceId, draftId, draft, template, assets, user }, { session, fetchImpl, config })
    onProgress?.(`Draft save response keys: ${responseKeys(saved).join(', ') || '(empty)'}`)
    const packageId = saved?.package_id ?? saved?.id
    if (packageId) assetIds.push(packageId)
    if (!packageId) throw new Error('CapCut draft save returned no package_id')
    const created = await createRenderTask(
      renderTaskBody({ template, draft, setting, draftId, packageId, workspaceId, assets, user, config }),
      { session, fetchImpl, config }
    )
    const task = await waitForRenderTask(created.task_id, { session, fetchImpl, config, onProgress })
    const url = renderDownloadUrl(task)
    if (task.status !== 1 || !url) throw new Error(`CapCut render task status ${task.status}`)
    return { url, cleanup }
  } catch (error) {
    await cleanup()
    throw error
  }
}
