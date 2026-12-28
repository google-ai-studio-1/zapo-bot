import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { extractQuotedMessage, extractRawQuotedMessage, unwrapMessage } from '../src/message.js'
import { downloadMediaToFile } from '../src/newsletterMedia.js'
import { fetchSizeLimitBytes, uploadToUp4ever } from '../src/up4ever.js'

const MEDIA_KEYS = [
  'imageMessage',
  'videoMessage',
  'audioMessage',
  'documentMessage',
  'stickerMessage',
  'ptvMessage'
]
const KIND_NAMES = {
  imageMessage: 'image',
  videoMessage: 'video',
  audioMessage: 'audio',
  documentMessage: 'document',
  stickerMessage: 'sticker',
  ptvMessage: 'video'
}

function isViewOnce(message) {
  if (!message || typeof message !== 'object') return false
  if (message.viewOnceMessage || message.viewOnceMessageV2 || message.viewOnceMessageV2Extension) {
    return true
  }
  const inner = unwrapMessage(message)
  return MEDIA_KEYS.some((key) => inner?.[key]?.viewOnce)
}

function findMedia(candidate) {
  if (!candidate) return null
  for (const key of MEDIA_KEYS) {
    if (candidate[key]) return { key, message: candidate[key], source: candidate }
  }
  return null
}

export function sanitizeFileName(name) {
  if (typeof name !== 'string') return ''
  return name
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .replace(/^\.+/, '')
    .trim()
}

function extensionFor(mimetype) {
  if (typeof mimetype !== 'string') return ''
  const subtype = mimetype.split(';')[0].split('/')[1] ?? ''
  const clean = subtype.replace(/^x-/, '').replace(/[^a-z0-9]/gi, '')
  return clean ? `.${clean.toLowerCase()}` : ''
}

export function fileNameFor(found) {
  const fromMessage = sanitizeFileName(found.message.fileName)
  if (fromMessage) return fromMessage
  return `${KIND_NAMES[found.key]}${extensionFor(found.message.mimetype)}`
}

function formatBytes(bytes) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${Number.isInteger(value) ? value : value.toFixed(1)} ${units[unit]}`
}

export default {
  name: 'u4',
  description: 'Upload replied media to up-4ever and reply with the file URL',
  usage: '.u4 (reply to media or a document, or send media with .u4 as its caption)',
  async execute(ctx) {
    if (ctx.args.length > 0) {
      await ctx.reply('Usage: .u4. Reply to media or a document, or send media with .u4 as its caption.')
      return
    }
    const direct = findMedia(unwrapMessage(ctx.event.message))
    const rawQuoted = extractRawQuotedMessage(ctx.event.message)
    const found = direct ?? findMedia(extractQuotedMessage(ctx.event.message))
    if (!found) {
      await ctx.reply('Reply to media or a document with .u4, or send media with .u4 as its caption.')
      return
    }
    if (isViewOnce(direct ? ctx.event.message : rawQuoted)) {
      await ctx.reply('View once media cannot be uploaded.')
      return
    }
    const dir = await mkdtemp(join(tmpdir(), 'u4-'))
    const filePath = join(dir, 'input')
    try {
      try {
        await downloadMediaToFile(ctx.client, found.source, filePath)
      } catch (error) {
        ctx.logger?.warn('u4 media download failed', { message: error.message })
        await ctx.reply('Could not download that media. It may have expired.')
        return
      }
      const { size } = await stat(filePath)
      const limit = await fetchSizeLimitBytes()
      if (limit !== null && size > limit) {
        await ctx.reply(
          `That file is ${formatBytes(size)}, over the anonymous upload limit of ${formatBytes(limit)}.`
        )
        return
      }
      let result
      try {
        result = await uploadToUp4ever({
          filePath,
          fileName: fileNameFor(found),
          fileSize: size
        })
      } catch (error) {
        ctx.logger?.warn('u4 upload failed', { message: error.message })
        await ctx.reply('Could not reach the upload service. Try again in a moment.')
        return
      }
      if (result.error === 'too-big') {
        await ctx.reply('That file is over the anonymous upload limit.')
        return
      }
      if (result.error) {
        ctx.logger?.warn('u4 upload rejected', {
          error: result.error,
          status: result.status,
          serverError: result.serverError
        })
        await ctx.reply('The upload service did not accept that file. Try again in a moment.')
        return
      }
      await ctx.reply(result.url)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}
