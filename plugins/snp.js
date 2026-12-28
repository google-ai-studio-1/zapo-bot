import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isNewsletterJid } from '../src/chatSend.js'
import { convertWasToAnimatedWebp } from '../src/lottieSticker.js'
import { downloadMediaToFile, uploadNewsletterMedia } from '../src/newsletterMedia.js'
import {
  findSticker,
  isLottieSticker,
  isPremiumSticker,
  preservedStickerFields,
  wrapPremiumSticker
} from '../src/premiumSticker.js'

function audioFields(audio) {
  const fields = {
    mimetype: audio.mimetype || 'audio/ogg; codecs=opus',
    ptt: audio.ptt ?? true
  }
  if (audio.seconds !== undefined && audio.seconds !== null) fields.seconds = audio.seconds
  if (audio.waveform) fields.waveform = audio.waveform
  return fields
}

async function sendToChannel(ctx, found, stickerPath, audioPath, fields) {
  const sticker = {
    type: 'sticker',
    media: stickerPath,
    ...fields
  }
  if (audioPath) {
    const audio = await uploadNewsletterMedia(
      ctx.client,
      audioPath,
      '/newsletter/newsletter-ptt',
      audioFields(found.audio).mimetype
    )
    sticker.audioMessage = {
      url: audio.url,
      directPath: audio.directPath,
      fileSha256: audio.fileSha256,
      fileLength: audio.fileLength,
      ...audioFields(found.audio)
    }
  }
  await ctx.client.newsletter.send(ctx.chatJid, sticker)
}

async function sendToChat(ctx, found, stickerPath, audioPath, fields) {
  const uploadOptions = { type: 'sticker', mimetype: fields.mimetype }
  if (fields.firstFrameLength) uploadOptions.firstFrameLength = fields.firstFrameLength
  const visual = await ctx.client.message.upload(stickerPath, uploadOptions)
  const stickerMessage = {
    url: visual.url,
    directPath: visual.directPath,
    mediaKey: visual.mediaKey,
    fileSha256: visual.fileSha256,
    fileEncSha256: visual.fileEncSha256,
    fileLength: visual.fileLength,
    mediaKeyTimestamp: visual.mediaKeyTimestamp,
    ...fields,
    stickerSentTs: Date.now()
  }
  if (visual.firstFrameSidecar) stickerMessage.firstFrameSidecar = visual.firstFrameSidecar
  if (audioPath) {
    const audio = await ctx.client.message.upload(audioPath, {
      type: 'ptt',
      mimetype: audioFields(found.audio).mimetype
    })
    stickerMessage.audioMessage = {
      url: audio.url,
      directPath: audio.directPath,
      mediaKey: audio.mediaKey,
      fileSha256: audio.fileSha256,
      fileEncSha256: audio.fileEncSha256,
      fileLength: audio.fileLength,
      mediaKeyTimestamp: audio.mediaKeyTimestamp,
      ...audioFields(found.audio)
    }
    if (audio.streamingSidecar) stickerMessage.audioMessage.streamingSidecar = audio.streamingSidecar
  }
  await ctx.client.message.send(ctx.chatJid, wrapPremiumSticker(stickerMessage, found.wrappers))
}

export default {
  name: 'snp',
  description: 'Re-send a replied premium sticker as a non-premium sticker',
  usage: '.snp (reply to a premium sticker)',
  async execute(ctx) {
    if (ctx.args.length > 0) {
      await ctx.reply('Usage: .snp. Reply to a premium sticker with .snp.')
      return
    }
    const found = findSticker(ctx.event)
    if (!found) {
      await ctx.reply('Reply to a premium sticker with .snp.')
      return
    }
    if (!found.sticker) {
      await ctx.reply('That is not a sticker. Reply to a premium sticker with .snp.')
      return
    }
    if (found.viewOnce) {
      await ctx.reply('View once stickers cannot be re-sent as non-premium.')
      return
    }
    const lottie = isLottieSticker(found.sticker, found.wrappers)
    if (!isPremiumSticker(found.sticker) && !lottie) {
      await ctx.reply('That sticker is not premium.')
      return
    }
    const dir = await mkdtemp(join(tmpdir(), 'snp-'))
    const stickerPath = join(dir, 'sticker')
    const audioPath = found.audio ? join(dir, 'audio') : null
    try {
      try {
        await downloadMediaToFile(ctx.client, found.source, stickerPath)
        if (audioPath) {
          await downloadMediaToFile(ctx.client, { audioMessage: found.audio }, audioPath)
        }
      } catch (error) {
        ctx.logger?.warn('snp sticker download failed', { message: error.message })
        await ctx.reply('Could not download that sticker. It may have expired.')
        return
      }
      let fields = preservedStickerFields(found.sticker, 0)
      let sendPath = stickerPath
      let sendFound = found
      if (lottie) {
        try {
          const converted = await convertWasToAnimatedWebp(stickerPath, dir)
          sendPath = converted.webpPath
          sendFound = { ...found, wrappers: [] }
          fields = {
            mimetype: 'image/webp',
            width: 512,
            height: 512,
            isAnimated: converted.isAnimated,
            premium: 0
          }
          if (converted.firstFrameLength) fields.firstFrameLength = converted.firstFrameLength
          for (const key of ['accessibilityLabel', 'emojis']) {
            if (found.sticker[key] !== undefined && found.sticker[key] !== null) {
              fields[key] = found.sticker[key]
            }
          }
        } catch (error) {
          ctx.logger?.warn('snp lottie conversion failed', { message: error.message })
          await ctx.reply('Could not convert that premium sticker to a normal sticker.')
          return
        }
      }
      try {
        if (isNewsletterJid(ctx.chatJid)) {
          await sendToChannel(ctx, sendFound, sendPath, audioPath, fields)
        } else {
          await sendToChat(ctx, sendFound, sendPath, audioPath, fields)
        }
      } catch (error) {
        ctx.logger?.warn('snp non-premium sticker send failed', { message: error.message })
        await ctx.reply('Could not send that sticker as non-premium.')
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}
