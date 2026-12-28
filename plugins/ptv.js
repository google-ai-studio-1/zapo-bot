import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileTypeFromFile, supportedMimeTypes } from 'file-type'
import { extractQuotedMessage, extractRawQuotedMessage, unwrapMessage } from '../src/message.js'
import { remuxMp4 } from '../src/videoRemux.js'
import { extractFirstFrame, fitVideoForCircle, probeDurationSeconds } from '../src/livePhoto.js'
import { sendToChat } from '../src/chatSend.js'
import { downloadMediaToFile } from '../src/newsletterMedia.js'

const videoMimeTypes = new Set(
  [...supportedMimeTypes].filter((mime) => mime.split('/')[0] === 'video')
)

function isViewOnce(message) {
  if (!message || typeof message !== 'object') return false
  if (message.viewOnceMessage || message.viewOnceMessageV2 || message.viewOnceMessageV2Extension) return true
  const inner = unwrapMessage(message)
  return Boolean(
    inner?.videoMessage?.viewOnce ||
    inner?.ptvMessage?.viewOnce ||
    inner?.documentMessage?.viewOnce
  )
}

function findMedia(candidate) {
  if (!candidate) return null
  if (candidate.videoMessage) return { message: candidate.videoMessage, source: candidate }
  if (candidate.ptvMessage) return { message: candidate.ptvMessage, source: candidate }
  if (candidate.documentMessage) return { message: candidate.documentMessage, source: candidate }
  return null
}

export default {
  name: 'ptv',
  description: 'Convert a video into a video note (circle video), any duration: reply with .ptv',
  usage: '.ptv [--fit] (reply to a video)',
  async execute(ctx) {
    const fit = ctx.args.includes('--fit')
    if (ctx.args.some((arg) => arg.startsWith('--') && arg !== '--fit')) {
      await ctx.reply('Usage: .ptv [--fit] (reply to a video)')
      return
    }
    const direct = unwrapMessage(ctx.event.message)
    const quoted = extractQuotedMessage(ctx.event.message)
    if (isViewOnce(ctx.event.message) || isViewOnce(extractRawQuotedMessage(ctx.event.message))) {
      await ctx.reply('That message is already view once.')
      return
    }
    const found = findMedia(direct) ?? findMedia(quoted)
    if (!found) {
      await ctx.reply('Reply to a video with .ptv.')
      return
    }
    const dir = await mkdtemp(join(tmpdir(), 'ptv-'))
    const filePath = join(dir, 'input')
    try {
      try {
        await downloadMediaToFile(ctx.client, found.source, filePath)
      } catch {
        await ctx.reply('Could not download that message. It may have expired.')
        return
      }
      const detected = await fileTypeFromFile(filePath)
      if (!detected || !videoMimeTypes.has(detected.mime)) {
        await ctx.reply('That is not a video.')
        return
      }
      let sendPath = filePath
      if (fit) {
        const fitPath = join(dir, 'fit.mp4')
        try {
          await fitVideoForCircle(filePath, fitPath)
        } catch {
          await ctx.reply('Could not fit that video for a video note.')
          return
        }
        sendPath = fitPath
      } else {
        const fastPath = join(dir, 'faststart.mp4')
        try {
          await remuxMp4(filePath, fastPath)
          sendPath = fastPath
        } catch (error) {
          ctx.logger?.warn('faststart remux failed, sending original file', { message: error.message })
        }
      }
      const media = found.message
      const content = { type: 'ptv', media: sendPath, mimetype: sendPath === filePath ? detected.mime : 'video/mp4' }
      let seconds = typeof media.seconds === 'number' ? media.seconds : null
      if (seconds === null) seconds = await probeDurationSeconds(sendPath)
      if (seconds !== null) content.seconds = Math.floor(seconds)
      try {
        const thumbPath = join(dir, 'thumb.jpg')
        await extractFirstFrame(sendPath, thumbPath)
        const thumbnail = await readFile(thumbPath)
        if (thumbnail.length > 0) content.jpegThumbnail = thumbnail
      } catch (error) {
        ctx.logger?.warn('video note thumbnail failed, sending without one', { message: error.message })
      }
      try {
        await sendToChat(ctx.client, ctx.chatJid, content)
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        await ctx.reply(`Could not send the video note: ${detail}`)
        return
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}
