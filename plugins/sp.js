import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isNewsletterJid } from '../src/chatSend.js'
import { downloadMediaToFile } from '../src/newsletterMedia.js'
import {
  findSticker,
  isPremiumSticker,
  preservedStickerFields,
  wrapPremiumSticker
} from '../src/premiumSticker.js'

async function sendToChannel(ctx, sticker, stickerPath) {
  await ctx.client.newsletter.send(ctx.chatJid, {
    type: 'sticker',
    media: stickerPath,
    ...preservedStickerFields(sticker)
  })
}

async function sendToChat(ctx, sticker, stickerPath, wrappers) {
  const fields = preservedStickerFields(sticker)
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
  await ctx.client.message.send(ctx.chatJid, wrapPremiumSticker(stickerMessage, wrappers))
}

export default {
  name: 'sp',
  description: 'Re-send a replied sticker as a premium sticker',
  usage: '.sp (reply to a sticker)',
  async execute(ctx) {
    if (ctx.args.length > 0) {
      await ctx.reply('Usage: .sp. Reply to a sticker with .sp.')
      return
    }
    const found = findSticker(ctx.event)
    if (!found) {
      await ctx.reply('Reply to a sticker with .sp.')
      return
    }
    if (!found.sticker) {
      await ctx.reply('That is not a sticker. Reply to a sticker with .sp.')
      return
    }
    if (found.viewOnce) {
      await ctx.reply('View once stickers cannot be re-sent as premium.')
      return
    }
    if (isPremiumSticker(found.sticker)) {
      await ctx.reply('That sticker is already premium.')
      return
    }
    if (found.hasAudio) {
      await ctx.reply(
        'Premium stickers cannot carry audio, so audio stickers cannot be re-sent as premium.'
      )
      return
    }
    const dir = await mkdtemp(join(tmpdir(), 'sp-'))
    const stickerPath = join(dir, 'sticker')
    try {
      try {
        await downloadMediaToFile(ctx.client, found.source, stickerPath)
      } catch (error) {
        ctx.logger?.warn('sp sticker download failed', { message: error.message })
        await ctx.reply('Could not download that sticker. It may have expired.')
        return
      }
      try {
        if (isNewsletterJid(ctx.chatJid)) {
          await sendToChannel(ctx, found.sticker, stickerPath)
        } else {
          await sendToChat(ctx, found.sticker, stickerPath, found.wrappers)
        }
      } catch (error) {
        ctx.logger?.warn('sp premium sticker send failed', { message: error.message })
        await ctx.reply('Could not send that sticker as premium.')
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}
