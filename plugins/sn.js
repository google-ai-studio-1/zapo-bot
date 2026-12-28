import { parsePhoneJid, toUserJid } from 'zapo-js'
import { extractMentionedJids, unwrapMessage } from '../src/message.js'
import { isNewsletterJid } from '../src/chatSend.js'

const MENTION_PATTERN = /@(\d{7,15})/g

function collectMentionedUsers(ctx) {
  const jids = new Set()
  for (const jid of extractMentionedJids(ctx.event.message)) {
    jids.add(toUserJid(jid))
  }
  const text =
    ctx.event.message?.extendedTextMessage?.text ?? ctx.event.message?.conversation ?? ''
  for (const match of text.matchAll(MENTION_PATTERN)) {
    jids.add(parsePhoneJid(match[1]))
  }
  return [...jids]
}

function quotedParticipant(ctx) {
  const unwrapped = unwrapMessage(ctx.event.message)
  if (!unwrapped) return null
  for (const value of Object.values(unwrapped)) {
    const contextInfo = value?.contextInfo
    if (contextInfo?.quotedMessage && contextInfo.participant) return toUserJid(contextInfo.participant)
  }
  return null
}

export default {
  name: 'sn',
  description: 'Save a person\'s number to the address book',
  usage: '.sn [name] | reply to a person with .sn [name] | .sn @person [name] (group only)',
  async execute(ctx) {
    if (isNewsletterJid(ctx.chatJid)) {
      await ctx.reply('This command only works in a group or private chat.')
      return
    }
    const mentioned = collectMentionedUsers(ctx)
    const repliedTo = quotedParticipant(ctx)
    let target = null
    if (mentioned.length > 0) target = mentioned[0]
    else if (repliedTo) target = repliedTo
    else if (!ctx.isGroup) target = toUserJid(ctx.chatJid)
    if (!target) {
      await ctx.reply('Reply to a person or tag them with .sn.')
      return
    }
    let displayName = null
    if (ctx.isGroup) {
      try {
        const metadata = await ctx.client.group.queryGroupMetadata(ctx.chatJid)
        const participant = (metadata?.participants ?? []).find((entry) =>
          entry.lid === target || entry.jid === target ||
          (entry.phoneNumber && parsePhoneJid(entry.phoneNumber) === target))
        if (participant?.phoneNumber) target = parsePhoneJid(participant.phoneNumber)
        else if (participant?.jid?.endsWith('@s.whatsapp.net')) target = participant.jid
      } catch (error) {
        ctx.logger?.warn('could not resolve contact number', { message: error.message })
      }
    }
    if (!displayName && ctx.contacts) {
      try {
        const record = await ctx.contacts.getByJid(target)
        displayName = record?.pushName ?? null
        if (target.endsWith('@lid') && record?.phoneNumber) target = parsePhoneJid(record.phoneNumber)
      } catch (error) {
        ctx.logger?.warn('could not load contact name', { message: error.message })
      }
    }
    if (target.endsWith('@lid')) {
      await ctx.reply('Could not resolve that person\'s phone number.')
      return
    }
    const name = ctx.args.filter((arg) => !/^@\d{7,15}$/.test(arg)).join(' ').trim()
    const number = target.split('@')[0]
    const fullName = name || displayName || number
    try {
      await ctx.client.chat.set({
        schema: 'Contact',
        id: target,
        fullName,
        firstName: fullName.split(/\s+/)[0]
      })
    } catch (error) {
      ctx.logger?.warn('could not save contact', { message: error.message })
      await ctx.reply('Could not save that number.')
      return
    }
    await ctx.reply(`Saved ${fullName} (${number}) to the address book.`)
  }
}
