import { getContentType, getContextInfo, proto, toUserJid, unwrapMessage } from 'zapo-js'
import { isNewsletterJid } from '../src/chatSend.js'

function supportsMentions(message, probeJid) {
  const key = getContentType(message)
  if (!key) return false
  if (key === 'conversation') return true
  try {
    const encoded = proto.Message.encode({
      [key]: { contextInfo: { mentionedJid: [probeJid] } }
    }).finish()
    const decoded = proto.Message.decode(encoded)
    return decoded[key]?.contextInfo?.mentionedJid?.includes(probeJid) === true
  } catch {
    return false
  }
}

function contentCopy(message) {
  const key = getContentType(message)
  const value = message[key]
  if (!value || typeof value !== 'object' || Array.isArray(value) || value instanceof Uint8Array) {
    return null
  }
  const copy = structuredClone(value)
  delete copy.contextInfo
  return { [key]: copy }
}

export default {
  name: 'h',
  description: 'Tag all group members, or the other person in a private chat, in a replied message',
  usage: '.h (reply to a message)',
  async execute(ctx) {
    if (isNewsletterJid(ctx.chatJid)) {
      await ctx.reply('This command only works in a group or private chat.')
      return
    }
    const quoted = getContextInfo(ctx.event.message)?.quotedMessage
    let target = quoted ? unwrapMessage(quoted) : null
    let text = null
    if (!target && ctx.args.length > 0) {
      text = ctx.args.join(' ')
    }
    if (!target && !text) {
      const direct = unwrapMessage(ctx.event.message)
      const key = getContentType(direct)
      const value = key ? direct[key] : null
      if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array)) {
        const ownText = typeof value.text === 'string' ? value.text.trim().split(/\s+/)[0] : null
        if (ownText !== '.h') target = direct
      }
    }
    if (!target && !text) {
      await ctx.reply('Reply to a message with .h.')
      return
    }
    if (target && !supportsMentions(target, ctx.chatJid)) {
      await ctx.reply('This message does not support mentions.')
      return
    }
    let memberJids
    if (ctx.isGroup) {
      let metadata
      try {
        metadata = await ctx.client.group.queryGroupMetadata(ctx.chatJid)
      } catch (error) {
        ctx.logger?.warn('could not load group members', { message: error.message })
        await ctx.reply('Could not load the group members.')
        return
      }
      memberJids = [...new Set((metadata?.participants ?? [])
        .map((participant) => participant.jid)
        .filter((jid) => typeof jid === 'string' && jid.length > 0)
        .map(toUserJid))]
      if (memberJids.length === 0) {
        await ctx.reply('This group has no members to tag.')
        return
      }
    } else {
      memberJids = [toUserJid(ctx.chatJid)]
    }
    if (text) {
      await ctx.client.message.send(ctx.chatJid, text, { mentions: memberJids })
      return
    }
    if (typeof target.conversation === 'string') {
      await ctx.client.message.send(ctx.chatJid, target.conversation, { mentions: memberJids })
      return
    }
    const content = contentCopy(target)
    if (!content) {
      await ctx.reply('This message does not support mentions.')
      return
    }
    if (!quoted) {
      const value = Object.values(content)[0]
      if (typeof value.caption === 'string' && value.caption.trim().split(/\s+/)[0] === '.h') {
        delete value.caption
      }
    }
    await ctx.client.message.send(ctx.chatJid, content, { mentions: memberJids })
  }
}
