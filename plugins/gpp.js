import { fileTypeFromBuffer } from 'file-type'
import { extractMentionedJids, unwrapMessage } from '../src/message.js'
import { isNewsletterJid } from '../src/chatSend.js'

function extractQuotedParticipant(message) {
  const unwrapped = unwrapMessage(message)
  return unwrapped?.extendedTextMessage?.contextInfo?.participant ?? null
}

export default {
  name: 'gpp',
  description: 'Get a profile picture: reply to a message, tag in a group, or bare .gpp in a group or channel for its picture',
  usage: '.gpp (reply, tag in a group, or bare in a group or channel)',
  async execute(ctx) {
    const unwrapped = unwrapMessage(ctx.event.message)
    const mentioned = extractMentionedJids(unwrapped)
    const quotedParticipant = extractQuotedParticipant(ctx.event.message)
    const inChannel = isNewsletterJid(ctx.chatJid)
    let targetJid = null
    let isGroupPicture = false
    let isChannelPicture = false
    if (ctx.isGroup) {
      targetJid = mentioned[0] ?? quotedParticipant ?? ctx.chatJid
      isGroupPicture = !mentioned[0] && !quotedParticipant
    } else if (inChannel) {
      targetJid = ctx.chatJid
      isChannelPicture = true
    } else {
      targetJid = quotedParticipant ?? ctx.chatJid
    }
    async function reply(text) {
      try {
        if (inChannel) await ctx.client.newsletter.send(ctx.chatJid, text)
        else await ctx.reply(text)
      } catch (error) {
        ctx.logger.warn('gpp reply failed', { err: error })
      }
    }
    if (!targetJid) {
      await reply('Usage: .gpp (tag someone or reply to their message)')
      return
    }
    let pictureUrl = null
    try {
      if (isChannelPicture) {
        const metadata = await ctx.client.newsletter.fetch(targetJid, { fetchFullImage: true })
        pictureUrl = metadata?.picture?.url ?? metadata?.preview?.url ?? null
      } else {
        const picture = await ctx.client.profile.getProfilePicture(targetJid, 'image')
        pictureUrl = picture?.url ?? null
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      await reply(`Could not get their profile picture: ${detail}`)
      return
    }
    if (!pictureUrl) {
      await reply(isChannelPicture
        ? 'This channel has no profile picture.'
        : isGroupPicture
          ? 'This group has no profile picture.'
          : 'That person has no profile picture.')
      return
    }
    let buffer
    try {
      const response = await fetch(pictureUrl)
      if (!response.ok) throw new Error(`download failed with status ${response.status}`)
      buffer = Buffer.from(await response.arrayBuffer())
    } catch {
      await reply('Could not download their profile picture.')
      return
    }
    const detected = await fileTypeFromBuffer(buffer)
    if (!detected || !detected.mime.startsWith('image/')) {
      await reply('Could not download their profile picture.')
      return
    }
    try {
      const content = { type: 'image', media: buffer, mimetype: detected.mime }
      if (inChannel) await ctx.client.newsletter.send(ctx.chatJid, content)
      else await ctx.client.message.send(ctx.chatJid, content)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      await reply(`Could not send their profile picture: ${detail}`)
    }
  }
}
