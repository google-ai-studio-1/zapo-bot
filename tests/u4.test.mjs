#!/usr/bin/env node
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import u4, { fileNameFor, sanitizeFileName } from '../plugins/u4.js'
import { fetchSizeLimitBytes, parseSizeLimitBytes, uploadToUp4ever } from '../src/up4ever.js'

function fail(message) {
  console.error('FAIL: ' + message)
  process.exitCode = 1
}

function check(condition, message) {
  if (!condition) fail(message)
}

const premiumTable = (free, registered, premium, label = 'Max upload file size') => `
<table class="u4-cmp">
<tr><th class="u4-cmp__feat">Features</th><th>Free</th><th>Registered</th><th class="u4-cmp__prem">Premium</th></tr>
<tr><td class="u4-cmp__feat">Download speed</td><td><b>1 MB/s</b></td><td><b>1 MB/s</b></td><td class="u4-cmp__prem"><b>Unlimited</b></td></tr>
<tr><td class="u4-cmp__feat">${label}</td><td><b>${free}</b></td><td><b>${registered}</b></td><td class="u4-cmp__prem"><b>${premium}</b></td></tr>
<tr><td class="u4-cmp__feat">Storage space</td><td><span class="u4-cmp__dash">&mdash;</span></td><td><b>120 GB</b></td><td class="u4-cmp__prem"><b>Unlimited</b></td></tr>
</table>`

check(parseSizeLimitBytes(premiumTable('300 Mb', '3000 Mb', 'Unlimited')) === 300 * 1024 ** 2, 'limit: current table shape')
check(parseSizeLimitBytes(premiumTable('500 Mb', '3000 Mb', 'Unlimited', 'Batas unggah')) === 500 * 1024 ** 2, 'limit: label change and value change')
check(parseSizeLimitBytes(premiumTable('1 GB', '10 GB', 'Unlimited')) === 1024 ** 3, 'limit: GB unit')
check(parseSizeLimitBytes(premiumTable('1,5 GB', '10 GB', 'Unlimited')) === Math.round(1.5 * 1024 ** 3), 'limit: decimal comma')
check(parseSizeLimitBytes('<html>no table</html>') === null, 'limit: missing table')
check(parseSizeLimitBytes(premiumTable('300 Mb', '300 Mb', 'Unlimited')) === null, 'limit: equal plain values rejected')
check(parseSizeLimitBytes(null) === null, 'limit: null input')

check(sanitizeFileName('a/b\\c:d*e?f"g<h>i|j.txt') === 'a_b_c_d_e_f_g_h_i_j.txt', 'name: separators stripped')
check(sanitizeFileName('  foto liburan 🌴.jpg ') === 'foto liburan 🌴.jpg', 'name: spaces and unicode kept')
check(sanitizeFileName('...hidden') === 'hidden', 'name: leading dots stripped')
check(sanitizeFileName('') === '', 'name: empty')
check(sanitizeFileName(undefined) === '', 'name: undefined')
check(fileNameFor({ key: 'documentMessage', message: { fileName: 'report.pdf' } }) === 'report.pdf', 'name: document fileName')
check(fileNameFor({ key: 'imageMessage', message: { mimetype: 'image/jpeg' } }) === 'image.jpeg', 'name: image from mimetype')
check(fileNameFor({ key: 'audioMessage', message: { mimetype: 'audio/ogg; codecs=opus' } }) === 'audio.ogg', 'name: voice note ogg')
check(fileNameFor({ key: 'stickerMessage', message: { mimetype: 'image/webp' } }) === 'sticker.webp', 'name: sticker webp')
check(fileNameFor({ key: 'videoMessage', message: {} }) === 'video', 'name: no mimetype no extension')

const dir = await mkdtemp(join(tmpdir(), 'u4-test-'))
const filePath = join(dir, 'input.bin')
await writeFile(filePath, Buffer.alloc(2048, 7))

function fakeFetch({ importBody, prerequestBody, chunkOk = true, chunkFails = 0 } = {}) {
  const calls = []
  let chunkAttempts = 0
  const impl = async (url, options = {}) => {
    calls.push({ url: String(url), options })
    if (String(url).endsWith('/premium/')) {
      return { ok: true, status: 200, text: async () => premiumTable('300 Mb', '3000 Mb', 'Unlimited') }
    }
    if (options.method === 'PUT') {
      chunkAttempts += 1
      const ok = chunkOk && chunkAttempts > chunkFails
      return { ok, status: ok ? 200 : 500, text: async () => JSON.stringify(ok ? { status: 'OK' } : { status: 'ERR' }) }
    }
    const fields = new URLSearchParams(options.body)
    if (fields.get('op') === 'start_upload') {
      return { ok: true, status: 200, text: async () => JSON.stringify(prerequestBody ?? { url: 'https://s9.up4ever.download/cgi-bin', plugin: 'xfspro' }) }
    }
    if (fields.get('op') === 'import_file') {
      return { ok: true, status: 200, text: async () => JSON.stringify(importBody ?? { status: 'OK', file_code: 'abc123', links: { download_link: 'https://www.up-4ever.net/abc123' } }) }
    }
    return { ok: false, status: 404, text: async () => 'nope' }
  }
  impl.calls = calls
  return impl
}

check((await fetchSizeLimitBytes(fakeFetch())) === 300 * 1024 ** 2, 'limit fetch: live shape')
check((await fetchSizeLimitBytes(async () => { throw new Error('down') })) === null, 'limit fetch: network failure is null')

const okFetch = fakeFetch()
const okResult = await uploadToUp4ever({ filePath, fileName: 'input.bin', fileSize: 2048 }, okFetch)
check(okResult.url === 'https://www.up-4ever.net/abc123', 'upload: download link returned')
const startFields = new URLSearchParams(okFetch.calls[0].options.body)
check(startFields.get('op') === 'start_upload' && startFields.get('file_size') === '2048' && startFields.get('file_name') === 'input.bin', 'upload: prerequest fields')
const putCall = okFetch.calls.find((call) => call.options.method === 'PUT')
check(putCall.url === 'https://s9.up4ever.download/cgi-bin/put_chunk_mt.cgi', 'upload: chunk endpoint from prerequest')
check(/^\d{16}$/.test(putCall.options.headers['x-upload-sid']), 'upload: sid shape')
check(putCall.options.headers['x-seek-to'] === '0', 'upload: seek offset')
const importFields = new URLSearchParams(okFetch.calls.at(-1).options.body)
check(importFields.get('op') === 'import_file' && importFields.get('fname') === 'input.bin', 'upload: import fields')
check(importFields.get('sid') === putCall.options.headers['x-upload-sid'], 'upload: sid consistent')

const retryResult = await uploadToUp4ever({ filePath, fileName: 'input.bin', fileSize: 2048 }, fakeFetch({ chunkFails: 2 }))
check(retryResult.url === 'https://www.up-4ever.net/abc123', 'upload: chunk retry recovers')

const chunkFailResult = await uploadToUp4ever({ filePath, fileName: 'input.bin', fileSize: 2048 }, fakeFetch({ chunkOk: false }))
check(chunkFailResult.error === 'chunk-failed', 'upload: chunk exhaustion is clean error')

const tooBigResult = await uploadToUp4ever(
  { filePath, fileName: 'input.bin', fileSize: 2048 },
  fakeFetch({ importBody: { error: 'file is too big' } })
)
check(tooBigResult.error === 'too-big', 'upload: too big recognized')

const serverErrorResult = await uploadToUp4ever(
  { filePath, fileName: 'input.bin', fileSize: 2048 },
  fakeFetch({ importBody: { error: 'something else' } })
)
check(serverErrorResult.error === 'server-error' && serverErrorResult.serverError === 'something else', 'upload: other server error kept')

const badPreResult = await uploadToUp4ever(
  { filePath, fileName: 'input.bin', fileSize: 2048 },
  fakeFetch({ prerequestBody: { plugin: 'xfspro' } })
)
check(badPreResult.error === 'prerequest-failed', 'upload: prerequest without url refused')

const htmlImportResult = await uploadToUp4ever({ filePath, fileName: 'input.bin', fileSize: 2048 }, async (url, options = {}) => {
  if (options.method === 'PUT') return { ok: true, status: 200, text: async () => '{"status":"OK"}' }
  const fields = new URLSearchParams(options.body)
  if (fields.get('op') === 'start_upload') {
    return { ok: true, status: 200, text: async () => '{"url":"https://s9.up4ever.download/cgi-bin","plugin":"xfspro"}' }
  }
  return { ok: false, status: 502, text: async () => '<html>bad gateway</html>' }
})
check(htmlImportResult.error === 'import-failed' && htmlImportResult.status === 502, 'upload: HTML import error clean')

const replies = []
const newsletterSent = []
let downloadedSource = null
const client = {
  message: {
    downloadToFile: async (source, path) => {
      downloadedSource = source
      await writeFile(path, Buffer.from('media bytes'))
    },
    send: async () => ({ id: 'x' })
  },
  newsletter: {
    send: async (jid, content) => {
      newsletterSent.push({ jid, content })
      return { id: 'n' }
    }
  }
}
function makeCtx(message, chatJid = '6281234567890@s.whatsapp.net', args = []) {
  return {
    client,
    args,
    chatJid,
    isGroup: chatJid.endsWith('@g.us'),
    event: { key: { remoteJid: chatJid, id: 'CMD1' }, message },
    logger: { warn: () => {} },
    reply: async (text) => {
      if (chatJid.endsWith('@newsletter')) newsletterSent.push({ jid: chatJid, content: text })
      replies.push(text)
    }
  }
}

const realFetch = globalThis.fetch
globalThis.fetch = fakeFetch()
try {
  replies.length = 0
  await u4.execute(makeCtx({ conversation: '.u4' }))
  check(replies.length === 1 && replies[0].includes('Reply to media'), 'plugin: no media refused once')

  replies.length = 0
  await u4.execute(makeCtx({ documentMessage: { fileName: 'a.pdf', mimetype: 'application/pdf', caption: '.u4' } }, '6281234567890@s.whatsapp.net', ['extra']))
  check(replies.length === 1 && replies[0].startsWith('Usage: .u4'), 'plugin: extra args refused')

  replies.length = 0
  await u4.execute(makeCtx({ imageMessage: { mimetype: 'image/jpeg', caption: '.u4' } }))
  check(replies.length === 1 && replies[0] === 'https://www.up-4ever.net/abc123', 'plugin: caption media uploads, URL replied')

  replies.length = 0
  await u4.execute(makeCtx({
    extendedTextMessage: {
      text: '.u4',
      contextInfo: { quotedMessage: { videoMessage: { mimetype: 'video/mp4' } } }
    }
  }, '120363000000000000@g.us'))
  check(replies.length === 1 && replies[0] === 'https://www.up-4ever.net/abc123', 'plugin: quoted media in group uploads')

  replies.length = 0
  newsletterSent.length = 0
  await u4.execute(makeCtx({ documentMessage: { fileName: 'a.pdf', mimetype: 'application/pdf', caption: '.u4' } }, '120363415234971896@newsletter'))
  check(replies.length === 1 && replies[0] === 'https://www.up-4ever.net/abc123', 'plugin: channel caption media uploads')

  replies.length = 0
  await u4.execute(makeCtx({ viewOnceMessageV2: { message: { imageMessage: { mimetype: 'image/jpeg', caption: '.u4' } } } }))
  check(replies.length === 1 && replies[0].includes('View once'), 'plugin: view once refused')

  replies.length = 0
  await u4.execute(makeCtx({
    extendedTextMessage: {
      text: '.u4',
      contextInfo: { quotedMessage: { viewOnceMessage: { message: { videoMessage: { mimetype: 'video/mp4' } } } } }
    }
  }))
  check(replies.length === 1 && replies[0].includes('View once'), 'plugin: quoted view once refused')

  for (const key of ['audioMessage', 'stickerMessage', 'ptvMessage']) {
    replies.length = 0
    await u4.execute(makeCtx({ [key]: { mimetype: 'application/octet-stream', caption: '.u4' } }))
    check(replies.length === 1 && replies[0] === 'https://www.up-4ever.net/abc123', `plugin: ${key} uploads`)
  }
} finally {
  globalThis.fetch = realFetch
}

globalThis.fetch = fakeFetch({ importBody: { error: 'file is too big' } })
try {
  replies.length = 0
  await u4.execute(makeCtx({ imageMessage: { mimetype: 'image/jpeg', caption: '.u4' } }))
  check(replies.length === 1 && replies[0].includes('over the anonymous upload limit'), 'plugin: server too-big is clean refusal')
} finally {
  globalThis.fetch = realFetch
}

await rm(dir, { recursive: true, force: true })
console.log('u4 tests passed')
