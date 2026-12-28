import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isNewsletterJid } from '../src/chatSend.js'
import { resolveChatTarget } from '../src/groupTarget.js'
import {
  convertLottieAnimationToAnimatedWebp,
  validateLottieAnimation
} from '../src/lottieSticker.js'
import { extractQuotedMessage, extractRawQuotedMessage, unwrapMessage } from '../src/message.js'
import { downloadMediaToFile } from '../src/newsletterMedia.js'

const USAGE =
  'Usage: .msp [--disablepremium] [channel JID]. Reply to a Lottie .json document with .msp, ' +
  'add --disablepremium to send it as a non-premium sticker, ' +
  'or add a channel JID to post the sticker there.'

function isJsonDocument(document) {
  if (!document) return false
  if (typeof document.mimetype === 'string' && document.mimetype.split(';')[0].trim() === 'application/json') {
    return true
  }
  return typeof document.fileName === 'string' && document.fileName.toLowerCase().endsWith('.json')
}

function isViewOnce(raw) {
  if (!raw || typeof raw !== 'object') return false
  if (raw.viewOnceMessage || raw.viewOnceMessageV2 || raw.viewOnceMessageV2Extension) return true
  return unwrapMessage(raw)?.documentMessage?.viewOnce === true
}

function findDocument(event) {
  const direct = unwrapMessage(event.message)
  if (direct?.documentMessage) {
    return { source: direct, document: direct.documentMessage, raw: event.message }
  }
  const quoted = extractQuotedMessage(event.message)
  if (quoted?.documentMessage) {
    return { source: quoted, document: quoted.documentMessage, raw: extractRawQuotedMessage(event.message) }
  }
  return null
}

function stickerFields(converted, premium) {
  const fields = {
    mimetype: 'image/webp',
    width: 512,
    height: 512,
    isAnimated: converted.isAnimated,
    premium
  }
  if (converted.firstFrameLength) fields.firstFrameLength = converted.firstFrameLength
  return fields
}

async function sendToChannel(client, channelJid, converted, premium) {
  await client.newsletter.send(channelJid, {
    type: 'sticker',
    media: converted.webpPath,
    ...stickerFields(converted, premium)
  })
}

async function sendToChat(client, chatJid, converted, premium) {
  const fields = stickerFields(converted, premium)
  const uploadOptions = { type: 'sticker', mimetype: fields.mimetype }
  if (fields.firstFrameLength) uploadOptions.firstFrameLength = fields.firstFrameLength
  const visual = await client.message.upload(converted.webpPath, uploadOptions)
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
  await client.message.send(chatJid, { stickerMessage })
}

export default {
  name: 'msp',
  description:
    'Make a premium sticker from a replied Lottie .json document. ' +
    'Add --disablepremium for a non-premium sticker, or a channel JID to post it there.',
  usage: '.msp [--disablepremium] [channel JID] (reply to a Lottie .json document)',
  async execute(ctx) {
    if (isNewsletterJid(ctx.chatJid)) {
      await ctx.reply(
        'Channels cannot receive documents, so .msp cannot run here. ' +
          'Reply to the .json document in a chat or group with .msp <channel JID> to post the sticker here.'
      )
      return
    }
    let premium = 1
    let targetArg = null
    for (const arg of ctx.args) {
      if (arg === '--disablepremium') {
        premium = 0
      } else if (!targetArg && isNewsletterJid(arg)) {
        targetArg = arg
      } else {
        await ctx.reply(USAGE)
        return
      }
    }
    const target = await resolveChatTarget(ctx, targetArg)
    if (!target) return
    const found = findDocument(ctx.event)
    if (!found) {
      await ctx.reply('Reply to a Lottie .json document with .msp, or send it with .msp as its caption.')
      return
    }
    if (isViewOnce(found.raw)) {
      await ctx.reply('View once documents cannot be turned into a sticker.')
      return
    }
    if (!isJsonDocument(found.document)) {
      await ctx.reply('That document is not JSON. Send a Lottie animation as a .json document.')
      return
    }
    const dir = await mkdtemp(join(tmpdir(), 'msp-'))
    const jsonPath = join(dir, 'animation.json')
    try {
      let animation
      try {
        await downloadMediaToFile(ctx.client, found.source, jsonPath)
        animation = JSON.parse((await readFile(jsonPath)).toString('utf8'))
      } catch (error) {
        ctx.logger?.warn('msp document read failed', { message: error.message })
        await ctx.reply(
          error instanceof SyntaxError
            ? 'That document is not valid JSON.'
            : 'Could not download that document. It may have expired.'
        )
        return
      }
      let converted
      try {
        validateLottieAnimation(animation)
        converted = await convertLottieAnimationToAnimatedWebp(animation, dir)
      } catch (error) {
        ctx.logger?.warn('msp lottie conversion failed', { message: error.message })
        await ctx.reply(
          error.code === 'lottie-invalid'
            ? `That JSON is not a usable Lottie sticker: ${error.message}.`
            : 'Could not convert that Lottie animation to a sticker.'
        )
        return
      }
      try {
        if (isNewsletterJid(target.targetJid)) {
          await sendToChannel(ctx.client, target.targetJid, converted, premium)
        } else {
          await sendToChat(ctx.client, target.targetJid, converted, premium)
        }
      } catch (error) {
        ctx.logger?.warn('msp sticker send failed', { message: error.message })
        await ctx.reply(premium ? 'Could not send that premium sticker.' : 'Could not send that sticker.')
        return
      }
      if (target.isOther) {
        await ctx.reply(`${premium ? 'Premium sticker' : 'Sticker'} sent to ${target.targetName}.`)
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}
