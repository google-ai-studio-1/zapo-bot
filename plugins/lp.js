import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileTypeFromFile } from 'file-type'
import { extractQuotedMessage, extractRawQuotedMessage, unwrapMessage } from '../src/message.js'
import { remuxMp4 } from '../src/videoRemux.js'
import { LIVE_PHOTO_SECONDS, MOTION_PHOTO, extractFirstFrame, probeDurationSeconds, trimVideo } from '../src/livePhoto.js'
import { isNewsletterJid, sendToChat } from '../src/chatSend.js'
import { downloadMediaToFile, uploadNewsletterMedia } from '../src/newsletterMedia.js'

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

function findVideo(candidate) {
  if (!candidate) return null
  if (candidate.videoMessage) return { message: candidate.videoMessage, source: candidate }
  if (candidate.documentMessage) return { message: candidate.documentMessage, source: candidate }
  return null
}

export default {
  name: 'lp',
  description: 'Convert a video into a Live Photo: reply with .lp',
  usage: '.lp (reply to a video)',
  async execute(ctx) {
    if (isViewOnce(ctx.event.message) || isViewOnce(extractRawQuotedMessage(ctx.event.message))) {
      await ctx.reply('That message is already view once.')
      return
    }
    const direct = unwrapMessage(ctx.event.message)
    const quoted = extractQuotedMessage(ctx.event.message)
    const directVideo = findVideo(direct)
    const found = directVideo ?? findVideo(quoted)
    if (!found) {
      await ctx.reply('Reply to a video with .lp.')
      return
    }
    const dir = await mkdtemp(join(tmpdir(), 'lp-'))
    const filePath = join(dir, 'input')
    try {
      try {
        await downloadMediaToFile(ctx.client, found.source, filePath)
      } catch {
        await ctx.reply('Could not download that message. It may have expired.')
        return
      }
      const detected = await fileTypeFromFile(filePath)
      if (!detected || detected.mime.split('/')[0] !== 'video') {
        await ctx.reply('That is not a video.')
        return
      }
      const media = found.message
      const caption = directVideo
        ? undefined
        : typeof media.caption === 'string' && media.caption.length > 0
          ? media.caption
          : undefined
      let seconds = typeof media.seconds === 'number' ? media.seconds : null
      if (seconds === null) seconds = await probeDurationSeconds(filePath)
      let sendPath = filePath
      if (seconds !== null && seconds > LIVE_PHOTO_SECONDS) {
        const trimmedPath = join(dir, 'trimmed.mp4')
        try {
          await trimVideo(filePath, trimmedPath, LIVE_PHOTO_SECONDS)
          sendPath = trimmedPath
          seconds = LIVE_PHOTO_SECONDS
        } catch (error) {
          ctx.logger?.warn('live photo trim failed, sending full video', { message: error.message })
        }
      }
      const fastPath = join(dir, 'faststart.mp4')
      try {
        await remuxMp4(sendPath, fastPath)
        sendPath = fastPath
      } catch (error) {
        ctx.logger?.warn('faststart remux failed, sending original file', { message: error.message })
      }
      const sendMime = sendPath === filePath ? detected.mime : 'video/mp4'
      const thumbPath = join(dir, 'frame.jpg')
      try {
        await extractFirstFrame(sendPath, thumbPath)
      } catch (error) {
        ctx.logger?.warn('live photo still extraction failed', { message: error.message })
        if (error.code === 'ffmpeg-missing') {
          await ctx.reply('ffmpeg is not installed on this phone, and .lp needs it to extract the still image. Install it with: pkg install ffmpeg')
        } else {
          await ctx.reply('Could not get a still image from that video.')
        }
        return
      }
      const parentContent = { type: 'image', media: thumbPath, mimetype: 'image/jpeg' }
      if (caption) parentContent.caption = caption
      const parent = await sendToChat(ctx.client, ctx.chatJid, parentContent)
      const parentId = parent?.id
      if (!parentId) {
        await ctx.reply('Could not send the Live Photo.')
        return
      }
      const parentKey = { remoteJid: ctx.chatJid, id: parentId, fromMe: true }
      if (ctx.isGroup) {
        const credentials = typeof ctx.client.getCredentials === 'function' ? ctx.client.getCredentials() : null
        const participant = credentials?.meLid ?? credentials?.meJid
        if (participant) parentKey.participant = participant
      }
      if (isNewsletterJid(ctx.chatJid)) {
        const video = await uploadNewsletterMedia(
          ctx.client,
          sendPath,
          '/newsletter/newsletter-video',
          sendMime
        )
        const child = {
          videoMessage: {
            url: video.url,
            directPath: video.directPath,
            fileSha256: video.fileSha256,
            fileLength: video.fileLength,
            mimetype: sendMime,
            motionPhotoPresentationOffsetMs: 0
          },
          messageContextInfo: {
            messageAssociation: { associationType: MOTION_PHOTO, parentMessageKey: parentKey }
          }
        }
        if (seconds !== null) child.videoMessage.seconds = seconds
        const options = video.handle
          ? { additionalAttributes: { media_id: video.handle } }
          : undefined
        await ctx.client.newsletter.send(ctx.chatJid, child, options)
        return
      }
      const child = {
        type: 'video',
        media: sendPath,
        mimetype: sendMime,
        motionPhotoPresentationOffsetMs: 0,
        messageContextInfo: { messageAssociation: { associationType: MOTION_PHOTO, parentMessageKey: parentKey } }
      }
      if (seconds !== null) child.seconds = seconds
      await ctx.client.message.send(ctx.chatJid, child)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}
