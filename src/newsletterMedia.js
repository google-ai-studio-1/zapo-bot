import { createHash, randomInt } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { unwrapMessage } from './message.js'

const MEDIA_UPLOAD_ID_MAX = 281474976710655
const DEFAULT_MEDIA_HOST = 'mmg.whatsapp.net'
const MEDIA_KEYS = [
  'imageMessage',
  'videoMessage',
  'audioMessage',
  'documentMessage',
  'stickerMessage',
  'ptvMessage'
]

async function fetchMediaConn(client) {
  const node = await client.lowlevel.query({
    tag: 'iq',
    attrs: { to: 's.whatsapp.net', type: 'set', xmlns: 'w:m' },
    content: [{ tag: 'media_conn', attrs: {} }]
  })
  const children = Array.isArray(node?.content) ? node.content : []
  const mediaConn = children.find((child) => child.tag === 'media_conn')
  if (!mediaConn?.attrs?.auth) {
    throw new Error('media_conn response is missing auth')
  }
  const hostNodes = Array.isArray(mediaConn.content) ? mediaConn.content : []
  const hosts = hostNodes
    .filter((child) => child.tag === 'host' && child.attrs?.hostname)
    .map((child) => ({
      hostname: child.attrs.hostname,
      isFallback: child.attrs.type === 'fallback'
    }))
  if (hosts.length === 0) {
    throw new Error('media_conn response contains no hosts')
  }
  return { auth: mediaConn.attrs.auth, hosts }
}

export async function uploadNewsletterMedia(client, filePath, uploadPath, mimetype) {
  const bytes = await readFile(filePath)
  const fileSha256 = createHash('sha256').update(bytes).digest()
  const hashToken = fileSha256.toString('base64url')
  const mediaConn = await fetchMediaConn(client)
  const host =
    mediaConn.hosts.find((entry) => !entry.isFallback)?.hostname ??
    mediaConn.hosts[0].hostname
  const mediaId = randomInt(0, MEDIA_UPLOAD_ID_MAX).toString(10)
  const url =
    `https://${host}${uploadPath}/${hashToken}` +
    `?auth=${encodeURIComponent(mediaConn.auth)}` +
    `&token=${encodeURIComponent(hashToken)}&media_id=${mediaId}`
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': mimetype },
    body: new Uint8Array(bytes)
  })
  if (!response.ok) {
    throw new Error(`newsletter media upload failed with status ${response.status}`)
  }
  const parsed = await response.json()
  if (!parsed?.url || !parsed?.direct_path) {
    throw new Error('newsletter media upload response is missing url or direct_path')
  }
  return {
    url: parsed.url,
    directPath: parsed.direct_path,
    handle: typeof parsed.handle === 'string' && parsed.handle ? parsed.handle : undefined,
    fileSha256: new Uint8Array(fileSha256),
    fileLength: bytes.length
  }
}

function plaintextMediaFields(source) {
  const message = source?.message ?? source
  const inner = unwrapMessage(message)
  if (!inner || typeof inner !== 'object') return undefined
  for (const key of MEDIA_KEYS) {
    const media = inner[key]
    if (media && !media.mediaKey && (media.url || media.directPath)) {
      return media
    }
  }
  return undefined
}

export async function downloadMediaToFile(client, source, filePath) {
  const media = plaintextMediaFields(source)
  if (!media) {
    await client.message.downloadToFile(source, filePath)
    return
  }
  const url = media.url ?? `https://${DEFAULT_MEDIA_HOST}${media.directPath}`
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`media download failed with status ${response.status}`)
  }
  const hash = createHash('sha256')
  const tap = new Transform({
    transform(chunk, encoding, callback) {
      hash.update(chunk)
      callback(null, chunk)
    }
  })
  const bodyStream = response.body
    ? Readable.fromWeb(response.body)
    : Readable.from([Buffer.from(await response.arrayBuffer())])
  await pipeline(bodyStream, tap, createWriteStream(filePath))
  if (media.fileSha256) {
    const expected = Buffer.from(media.fileSha256).toString('hex')
    if (hash.digest('hex') !== expected) {
      throw new Error('media download checksum mismatch')
    }
  }
}
