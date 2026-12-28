import assert from 'node:assert/strict'
import { cookieHeader, extractTemplateId, exportSettings, parseTemplatePage, renderDownloadUrl, signHeaders } from '../src/capcut.js'
import cc from '../plugins/cc.js'

assert.equal(extractTemplateId('https://www.capcut.com/template-detail/foo/7514161195658628413'), '7514161195658628413')
assert.equal(extractTemplateId('https://www.capcut.com/template-detail/7514161195658628413'), '7514161195658628413')
assert.equal(extractTemplateId('no link'), null)
assert.equal(parseTemplatePage('<script>'+JSON.stringify({templateDetail:{templateId:'7384010085200153857',title:'E-commerce UI template',segmentAmount:11,videoWidth:720,videoHeight:1280,templateDuration:10166}})+'</script>','7384010085200153857').slotCount,11)
const fixtureConfig = {
  origin: 'https://www.example.com', editorUrl: 'https://www.example.com/editor', apiHost: 'https://api.example.com',
  appId: 1, appVersion: '9.9.9', sdkVersion: '8.8.8', channel: 'sg', region: 'ID',
  sign: { prefix: '9e2c', suffix: '11ac', slice: 7, pf: '7', tdid: 'web' },
  definitions: { 720: '720p', 1080: '1080p' },
  endpoints: { multiGetTemplates: '/x/multi_get_templates', getTemplateDetail: '/x/get_template_detail', uploadSign: '/x/upload_sign', prepareUploadCloud: '/x/prepare_upload_cloud', createCloudAsset: '/x/create_cloud_asset', deleteAssets: '/x/asset/delete', saveVideoDraft: '/x/video_draft/save', getUserWorkspaces: '/x/get_user_workspaces', getUserInfo: '/x/web/user_info', createRenderTask: '/x/render_task/create', getRenderTask: '/x/render_task/batch_get' }
}
assert.equal(signHeaders('/lv/v1/render_task/create', { ...fixtureConfig, appVersion: '5.8.0' }, 0).sign, 'a84eef35b3ddabba248bf84d7a8833ce')
assert.equal(cookieHeader({cookies:[{name:'a',value:'1'},{name:'b',value:'2'}]}),'a=1; b=2')
assert.equal(renderDownloadUrl({render_task_media_meta:{VideoMeta:{Asset:{AssetMeta:{DownLoadUrl:'https://x/v.mp4'}}}}}),'https://x/v.mp4')

const page = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { template_id: '7514161195658628413', title: 'Demo', width: 1080, height: 1920, clips: [{ material_type: 'photo' }, { material_type: 'video' }, {}] } })}</script>`
const template = parseTemplatePage(page, '7514161195658628413')
assert.equal(template.slotCount, 3)
assert.deepEqual(template.slots, ['photo', 'video', 'any'])
assert.equal(exportSettings(template)[0].label, 'Original 1080x1920')
assert.equal(parseTemplatePage('<p>5 clips</p>', '1').slotCount, 5)
assert.equal(parseTemplatePage('<p>nothing</p>', '1'), null)
assert.equal(cc.name, 'cc')

let replied = ''
await cc.execute({ chatJid: '1@newsletter', args: [], reply: async (t) => { replied = t } })
assert.match(replied, /Channels do not support/)
console.log('cc ok')

import { buildDraft, parseCookieFile, unzipEntries } from '../src/capcut.js'
import { deflateRawSync } from 'node:zlib'
assert.deepEqual(parseCookieFile('#HttpOnly_.capcut.com\tTRUE\t/\tTRUE\t1\tsessionid\tabc\nwww.capcut.com\tFALSE\t/\tFALSE\t1\tttwid\txyz'), { cookie: 'sessionid=abc; ttwid=xyz', origin: 'https://capcut.com' })
assert.equal(parseCookieFile('{"cookie":"sessionid=abc"}').cookie, 'sessionid=abc')
const name = Buffer.from('template.json'); const raw = Buffer.from('{"ok":1}'); const comp = deflateRawSync(raw)
const head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8)
head.writeUInt32LE(comp.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(name.length, 26)
assert.equal(unzipEntries(Buffer.concat([head, name, comp]))[0].data.toString(), '{"ok":1}')
const built = buildDraft(
  { materials: { videos: [{ id: 'm1', path: 'old.jpg', type: 'photo' }] }, mutable_config: { mutable_materials: [{ id: 'm1' }] }, canvas_config: {} },
  { id: '1', materialIds: ['m1'] },
  [{ kind: 'photo', filePath: '/tmp/slot-1.jpg' }], 'draft42'
)
assert.equal(built.draft.id, 'draft42')
assert.equal(built.draft.materials.videos[0].path, 'materials/photo/slot-1.jpg')
assert.equal(built.draft.mutable_config.mutable_materials[0].is_user_modified, true)

import { assetFileType, crc32, prepareUpload, uploadAsset } from '../src/capcut.js'
assert.equal(assetFileType('video/a.bin', Buffer.from([0,0,0,24,102,116,121,112,105,115,111,109])), 'video')
assert.equal(assetFileType('materials/photo/slot-1.bin', Buffer.from([0xff,0xd8,0xff,0,0,0,0,0,0,0,0,0])), 'image')
assert.equal(assetFileType('materials/audio/x.bin'), 'audio')
assert.equal(crc32(Buffer.from('123456789')), 'cbf43926')

const calls = []
const mockFetch = async (url, init = {}) => {
  calls.push({ url: String(url), init })
  const json = (obj) => ({ ok: true, status: 200, json: async () => obj })
  const u = String(url)
  if (u.includes('prepare_upload_cloud')) {
    const body = JSON.parse(init.body)
    if (body.md5) return json({ ret: '0', data: { state: 1, upload_id: 'up1', everphoto_user_id: 'ev1' } })
    return json({ ret: '0', data: { security_token: { access_key_id: 'AK', secret_access_key: 'SK', session_token: 'ST' }, service_id: 'svc', upload_domain: 'vod.example.com', everphoto_user_id: 'ev1' } })
  }
  if (u.includes('ApplyUploadInner')) return json({ Result: { InnerUploadAddress: { UploadNodes: [{ UploadHost: 'tos.example.com', SessionKey: 'sess', UploadHeader: {}, StoreInfos: [{ Auth: 'auth', StoreUri: 'store/uri' }] }] } } })
  if (u.includes('phase=init')) return json({ code: 2000, data: { uploadid: 'tid' } })
  if (u.includes('phase=transfer') || u.includes('phase=finish')) return json({ code: 2000 })
  if (u.includes('CommitUploadInner')) return json({ Result: { Results: [{ Vid: 'vid1', VideoMeta: { Uri: 'uri1' } }] } })
  if (u.includes('create_cloud_asset')) return json({ ret: '0', data: { cloud_asset: { asset_id: 'asset1' } } })
  throw new Error(`unexpected ${u}`)
}
const uploaded = await uploadAsset(
  { data: Buffer.from('hello'), source_path: 'video/clip.mp4' },
  { session: { cookie: 'sessionid=x' }, fetchImpl: mockFetch, workspaceId: 'ws1', config: fixtureConfig }
)
assert.equal(uploaded.meta, '{"visible":true}')
assert.equal(uploaded.source_path, 'video/clip.mp4')
const prepareBody = JSON.parse(calls[0].init.body)
assert.deepEqual(
  { workspace_id: prepareBody.workspace_id, space_id: prepareBody.space_id, size: prepareBody.size, file_type: prepareBody.file_type, is_web_user: prepareBody.is_web_user },
  { workspace_id: 'ws1', space_id: '0', size: 5, file_type: 'video', is_web_user: true }
)
assert.ok(prepareBody.md5)
assert.ok(calls.some((c) => c.url.includes('ApplyUploadInner') && c.url.includes('SpaceName=svc') && c.init.headers.authorization.startsWith('AWS4-HMAC-SHA256')))
assert.ok(calls.some((c) => c.url.includes('phase=transfer') && c.init.headers['content-crc32'] === crc32(Buffer.from('hello'))))
const finishCall = calls.find((c) => c.url.includes('phase=finish'))
assert.equal(finishCall.init.body, `1:${crc32(Buffer.from('hello'))}`)
assert.equal(finishCall.init.headers['content-type'], 'text/plain;charset=UTF-8')
assert.ok(!finishCall.url.includes('size='))
const createBody = JSON.parse(calls.find((c) => c.url.includes('create_cloud_asset')).init.body)
assert.equal(createBody.asset.uri, 'uri1')
assert.equal(createBody.asset.upload_id, 'up1')
assert.equal(createBody.everphoto_id, 'ev1')
console.log('cc upload ok')

import { parseCommitUpload, responseKeys } from '../src/capcut.js'
assert.deepEqual(parseCommitUpload({ Results: [{ Uri: 'u2', Vid: 'v2' }] }), { uri: 'u2', vid: 'v2' })
assert.deepEqual(parseCommitUpload({ Data: { ObjectMeta: { Uri: 'u3' } } }), { uri: 'u3', vid: undefined })
assert.deepEqual(parseCommitUpload({}, 'store/uri'), { uri: 'store/uri', vid: undefined })
assert.deepEqual(responseKeys({ Results: [{ Foo: 1 }] }), ['Results', 'Results.0', 'Results.0.Foo'])
const commitBody = JSON.parse(calls.find((c) => c.url.includes('CommitUploadInner')).init.body)
assert.deepEqual(commitBody.Functions, [{ Name: 'GetMeta' }])
console.log('cc commit ok')

import { definitionFor, getUserWorkspaces, renderTaskBody } from '../src/capcut.js'
assert.equal(definitionFor(720, 1280, fixtureConfig.definitions), '720p')
assert.equal(definitionFor(1080, 1920, fixtureConfig.definitions), '1080p')
const body = renderTaskBody({
  template: { id: '7384010085200153857', title: 'Demo', width: 720, height: 1280, durationMs: 10166 },
  draft: { fps: 30, duration: 10166666, canvas_config: { width: 720, height: 1280 } },
  draftId: 123, packageId: 456, workspaceId: 789,
  assets: [{ source_path: 'materials/photo/slot-1.jpg', md5: 'abc' }],
  user: { uid: 42, region: 'ID' }, config: fixtureConfig
})
assert.equal(body.definition, '720p')
assert.equal(body.quality, 1)
assert.equal(body.duration, 10.166666)
assert.equal(body.draft_id, '123')
assert.equal(body.package_id, '456')
assert.equal(body.from_workspace_id, '789')
assert.equal(body.to_workspace_id, '789')
assert.equal(body.uid, '42')
assert.equal(body.region, 'ID')
assert.deepEqual(body.local_path_to_md5, { 'materials/photo/slot-1.jpg': 'abc' })
assert.ok(body.video_id && body.video_name && body.extra && body.custom_info && body.extra_render_config)
let workspaceBody
await getUserWorkspaces({ config: fixtureConfig, fetchImpl: async (url, init) => {
  workspaceBody = JSON.parse(init.body)
  return { ok: true, status: 200, json: async () => ({ ret: '0', data: {} }) }
} })
assert.deepEqual(workspaceBody, { cursor: '', count: 20, need_convert_workspace: true })
console.log('cc render ok')

import { cloudDraftMeta, saveVideoDraft } from '../src/capcut.js'
assert.equal(body.type, 3)
const meta = cloudDraftMeta({ draftId: 'd1', template: { id: '9', title: 'T', durationMs: 10166, slotCount: 11 }, draft: { duration: 10166666 }, assets: [{ size: 5 }], user: { uid: 42 }, config: fixtureConfig, now: 1000 })
assert.equal(meta.draft.type, 1)
assert.equal(meta.draft.templateId, '9')
assert.equal(meta.draft.segmentCount, 11)
assert.equal(meta.uploadSource.owner, '42')
let saveBody
await saveVideoDraft({ workspaceId: 'ws', draftId: 'd1', draft: { id: 'd1' }, template: { id: '9', title: 'T', durationMs: 1, slotCount: 1 }, assets: [{ md5: 'm', size: 5, source_path: 'materials/photo/slot-1.jpg', asset_id: 'drop' }], user: { uid: 42 } }, { session: { cookie: '_tea_web_id=7719275792081667604; sessionid=x' }, config: fixtureConfig, fetchImpl: async (url, init) => { saveBody = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ ret: '0', data: { package_id: 'p1', complete_at: 1 } }) } } })
assert.deepEqual(Object.keys(saveBody).sort(), ['base_package_id','cover_image_content','device_id','is_cover_change','package_assets','package_key','package_type','render_mutable_list','render_segment_list','template_data','template_meta','workspace_id'])
assert.deepEqual(saveBody.package_assets, [{ md5: 'm', size: 5, source_path: 'materials/photo/slot-1.jpg' }])
assert.equal(saveBody.cover_image_content, '')
assert.equal(saveBody.is_cover_change, false)
assert.deepEqual(saveBody.render_mutable_list, [])
assert.deepEqual(saveBody.render_segment_list, [])
assert.equal(saveBody.device_id, '7719275792081667604')
assert.equal(JSON.parse(saveBody.template_meta).draft.id, 'd1')
console.log('cc save payload ok')

import { discoverCapcutConfig, waitForRenderTask } from '../src/capcut.js'
const bundle = [
  '"/a/multi_get_templates" "/a/get_template_detail" "/a/upload_sign" "/a/prepare_upload_cloud" "/a/create_cloud_asset" "/a/asset/delete"',
  '"/a/video_draft/save" "/a/get_user_workspaces" "/a/web/user_info" "/a/render_task/create" "/a/render_task/batch_get"',
  'sign=`9e2c|${u.slice(-7)}|7|${v}|${t}|web|11ac`,pf:"7",tdid:"web"',
  'defs={720:"720p",1080:"1080p"}'
].join(';')
const discoveryFetch = async (url) => {
  const u = String(url)
  const page = (text) => ({ ok: true, status: 200, url: u, text: async () => text })
  if (u.endsWith('/bundle.js')) return page(bundle)
  if (u.includes('/editor')) return page('<script type="application/json">' + JSON.stringify({ appVersion: '1.2.3', sdkVersion: '4.5.6', API_HOST: 'https://api.example.com', appId: 42, channel: 'sg' }) + '</script><script src="/bundle.js"></script>')
  if (u.includes('/tools/')) return page('<a href="/editor">editor</a>')
  return page('<a href="/tools/online-video-editor">tools</a>')
}
const discovered = await discoverCapcutConfig('https://www.example.com/templates/123', discoveryFetch)
assert.equal(discovered.appVersion, '1.2.3')
assert.equal(discovered.sdkVersion, '4.5.6')
assert.equal(discovered.apiHost, 'https://api.example.com')
assert.equal(discovered.endpoints.createRenderTask, '/a/render_task/create')
assert.equal(discovered.sign.prefix, '9e2c')
assert.equal(discovered.definitions[720], '720p')
let renderChecks = 0
const finished = await waitForRenderTask('task1', { config: fixtureConfig, fetchImpl: async () => {
  renderChecks++
  return { ok: true, status: 200, json: async () => ({ ret: '0', data: { render_task: { task1: { status: renderChecks < 3 ? 0 : 1 } } } }) }
} })
assert.equal(finished.status, 1)
assert.equal(renderChecks, 3)
console.log('cc discovery ok')

import { assignAlbumToSlots, getAlbumMedia, recordAlbumMedia } from '../src/albumMedia.js'
const albumEvent = (chatJid, id, kind, albumId) => ({
  key: { remoteJid: chatJid, id, fromMe: false },
  message: {
    ...(kind === 'photo' ? { imageMessage: { mimetype: 'image/jpeg' } } : { videoMessage: { mimetype: 'video/mp4' } }),
    messageContextInfo: { messageAssociation: { parentMessageKey: { id: albumId, remoteJid: chatJid, fromMe: false } } }
  }
})
recordAlbumMedia(albumEvent('6281@s.whatsapp.net', 'a1', 'video', 'ALB-CC'))
recordAlbumMedia(albumEvent('6281@s.whatsapp.net', 'a2', 'photo', 'ALB-CC'))
recordAlbumMedia(albumEvent('6281@s.whatsapp.net', 'a3', 'photo', 'ALB-CC'))
recordAlbumMedia(albumEvent('6281@s.whatsapp.net', 'a4', 'photo', 'ALB-CC'))
const ccAlbum = getAlbumMedia('6281@s.whatsapp.net', 'ALB-CC')
assert.deepEqual(ccAlbum.map((item) => item.id), ['a1', 'a2', 'a3', 'a4'])
assert.deepEqual(getAlbumMedia('6281@s.whatsapp.net', 'a2').map((item) => item.id), ['a1', 'a2', 'a3', 'a4'])
const photoOnly = assignAlbumToSlots(ccAlbum, ['photo', 'photo'])
assert.deepEqual(photoOnly.assigned.map((item) => item.media.id), ['a2', 'a3'])
assert.equal(photoOnly.discarded, 2)
const anySlots = assignAlbumToSlots(ccAlbum, ['any', 'any', 'any'])
assert.deepEqual(anySlots.assigned.map((item) => item.media.id), ['a1', 'a2', 'a3'])
assert.equal(anySlots.discarded, 1)
const videoOnly = assignAlbumToSlots(ccAlbum, ['video'])
assert.deepEqual(videoOnly.assigned.map((item) => item.media.id), ['a1'])
console.log('cc album ok')
assert.deepEqual(
  exportSettings({ width: 720, height: 1280, definitions: { 360: '360p', 720: '720p', 1080: '1080p', 1440: '2k' } }).map((item) => item.label),
  ['360p (360x640)', '720p (720x1280)', '1080p (1080x1920)', '2k (1440x2560)']
)
console.log('cc definitions ok')
import { deleteWorkspaceAssets } from '../src/capcut.js'
let deleteBody
await deleteWorkspaceAssets('ws1', ['a1', 'a1', null, 'p1'], { config: fixtureConfig, fetchImpl: async (url, init) => { deleteBody = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ ret: '0', data: {} }) } } })
assert.deepEqual(deleteBody, { workspace_id: 'ws1', asset_ids: ['a1', 'p1'] })
console.log('cc cleanup ok')

let transferAttempts = 0
const closedSocketFetch = async (url, init = {}) => {
  const u = String(url)
  if (u.includes('phase=transfer')) {
    transferAttempts++
    if (transferAttempts === 1) {
      const error = new TypeError('fetch failed')
      error.cause = Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' })
      throw error
    }
    assert.equal(init.headers.connection, 'close')
  }
  return mockFetch(url, init)
}
const reuploaded = await uploadAsset(
  { data: Buffer.from('hello'), source_path: 'video/clip.mp4' },
  { session: { cookie: 'sessionid=x' }, fetchImpl: closedSocketFetch, workspaceId: 'ws1', config: fixtureConfig }
)
assert.equal(reuploaded.asset_id, 'asset1')
assert.equal(transferAttempts, 2)
console.log('cc closed socket ok')
