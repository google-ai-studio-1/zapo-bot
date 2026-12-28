import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileTypeFromFile, supportedMimeTypes } from 'file-type'
import { extractQuotedMessage, extractRawQuotedMessage, unwrapMessage } from '../src/message.js'
import { remuxMp4 } from '../src/videoRemux.js'
import { isNewsletterJid } from '../src/chatSend.js'

const imageMimeTypes = new Set(
  [...supportedMimeTypes].filter((mime) => mime.split('/')[0] === 'image')
)
const videoMimeTypes = new Set(
  [...supportedMimeTypes].filter((mime) => mime.split('/')[0] === 'video')
)
const audioMimeTypes = new Set(
  [...supportedMimeTypes].filter((mime) => mime.split('/')[0] === 'audio')
)

function isViewOnce(message) {
  if (!message || typeof message !== 'object') return false
  if (message.viewOnceMessage || message.viewOnceMessageV2 || message.viewOnceMessageV2Extension) return true
  const inner = unwrapMessage(message)
  return Boolean(
    inner?.imageMessage?.viewOnce ||
    inner?.videoMessage?.viewOnce ||
    inner?.audioMessage?.viewOnce ||
    inner?.documentMessage?.viewOnce ||
    inner?.extendedTextMessage?.viewOnce
  )
}

function findMedia(candidate) {
  if (!candidate) return null
  if (candidate.imageMessage) return { message: candidate.imageMessage, source: candidate }
  if (candidate.videoMessage) return { message: candidate.videoMessage, source: candidate }
  if (candidate.audioMessage) return { message: candidate.audioMessage, source: candidate }
  if (candidate.documentMessage) return { message: candidate.documentMessage, source: candidate }
  return null
}

function quotedText(candidate) {
  if (!candidate) return null
  return candidate.conversation ?? candidate.extendedTextMessage?.text ?? null
}

export default {
  name: 'svo',
  description: 'Resend a video, image, audio, voice note or text as view once: reply with .svo',
  usage: '.svo (reply to a video, image, audio, voice note or text)',
  async execute(ctx) {
    if (isNewsletterJid(ctx.chatJid)) {
      await ctx.reply('View once does not work in a channel.')
      return
    }
    const direct = unwrapMessage(ctx.event.message)
    const quoted = extractQuotedMessage(ctx.event.message)
    if (isViewOnce(ctx.event.message) || isViewOnce(extractRawQuotedMessage(ctx.event.message))) {
      await ctx.reply('That message is already view once.')
      return
    }
    const directMedia = findMedia(direct)
    const found = directMedia ?? findMedia(quoted)
    const text = quotedText(quoted) ?? (ctx.args.length > 0 ? ctx.args.join(' ') : null)
    if (!found && !text) {
      await ctx.reply('Reply to a video, image, audio, voice note or text with .svo.')
      return
    }
    if (!found) {
      await ctx.client.message.send(ctx.chatJid, {
        viewOnceMessageV2: { message: { extendedTextMessage: { text, viewOnce: true } } }
      })
      return
    }
    const dir = await mkdtemp(join(tmpdir(), 'svo-'))
    const filePath = join(dir, 'input')
    try {
      try {
        await ctx.client.message.downloadToFile(found.source, filePath)
      } catch {
        await ctx.reply('Could not download that message. It may have expired.')
        return
      }
      const detected = await fileTypeFromFile(filePath)
      if (!detected) {
        await ctx.reply('That document is not a video, image or audio.')
        return
      }
      let sendPath = filePath
      if (videoMimeTypes.has(detected.mime)) {
        const fastPath = join(dir, 'faststart.mp4')
        try {
          await remuxMp4(filePath, fastPath)
          sendPath = fastPath
        } catch (error) {
          ctx.logger?.warn('faststart remux failed, sending original file', { message: error.message })
        }
      }
      const media = found.message
      const caption = directMedia
        ? undefined
        : typeof media.caption === 'string' && media.caption.length > 0
          ? media.caption
          : undefined
      if (imageMimeTypes.has(detected.mime)) {
        const content = { type: 'image', media: sendPath, mimetype: detected.mime }
        if (caption) content.caption = caption
        await ctx.client.message.send(ctx.chatJid, content, { viewOnce: true })
      } else if (videoMimeTypes.has(detected.mime)) {
        const content = { type: 'video', media: sendPath, mimetype: sendPath === filePath ? detected.mime : 'video/mp4', gifPlayback: media.gifPlayback ?? false }
        if (caption) content.caption = caption
        if (typeof media.seconds === 'number') content.seconds = media.seconds
        await ctx.client.message.send(ctx.chatJid, content, { viewOnce: true })
      } else if (audioMimeTypes.has(detected.mime)) {
        const content = { type: 'audio', media: sendPath, mimetype: detected.mime, ptt: media.ptt ?? false }
        if (typeof media.seconds === 'number') content.seconds = media.seconds
        if (media.waveform) content.waveform = media.waveform
        await ctx.client.message.send(ctx.chatJid, content, { viewOnce: true })
      } else {
        await ctx.reply('That document is not a video, image or audio.')
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}
