import { parsePhoneJid, toUserJid } from 'zapo-js'
import { extractMentionedJids, unwrapMessage } from '../src/message.js'
import { isNewsletterJid } from '../src/chatSend.js'

const MENTION_PATTERN = /@(\d{7,15})/g

function collectMentionedUsers(ctx) {
  const mentioned = extractMentionedJids(ctx.event.message).map(toUserJid)
  if (mentioned.length > 0) return [...new Set(mentioned)]
  const jids = new Set()
  const text =
    ctx.event.message?.extendedTextMessage?.text ?? ctx.event.message?.conversation ?? ''
  for (const match of text.matchAll(MENTION_PATTERN)) {
    jids.add(parsePhoneJid(match[1]))
  }
  return [...jids]
}

async function canonicalUsers(ctx, jids) {
  if (!ctx.isGroup) return jids
  let metadata
  try {
    metadata = await ctx.client.group.queryGroupMetadata(ctx.chatJid)
  } catch {
    return jids
  }
  const aliasToLid = new Map()
  for (const participant of metadata?.participants ?? []) {
    const lid = [participant.lid, participant.jid].find((jid) => jid?.endsWith('@lid'))
    if (!lid) continue
    for (const form of [participant.jid, participant.lid, participant.phoneNumber]) {
      if (form) aliasToLid.set(toUserJid(form), toUserJid(lid))
    }
  }
  return [...new Set(jids.map((jid) => aliasToLid.get(jid) ?? jid))]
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

async function toggleAllow(ctx, kind, jid) {
  if (await ctx.db.isAllowed(kind, jid)) {
    await ctx.db.removeAllow(kind, jid)
    return false
  }
  await ctx.db.addAllow(kind, jid)
  return true
}

export default {
  name: 'allow',
  description: 'Toggle whether the bot replies in this chat or to a mentioned or replied-to person; run again on the same target to turn it off',
  usage: '.allow | .allow @person (group only) | reply to a person with .allow (group only)',
  async execute(ctx) {
    if (!ctx.isOwner) {
      await ctx.reply('Only the owner can use this command.')
      return
    }
    if (isNewsletterJid(ctx.chatJid)) {
      const allowed = await toggleAllow(ctx, 'channel', toUserJid(ctx.chatJid))
      await ctx.reply(allowed
        ? 'This channel is now allowed. The bot will reply to commands posted here.'
        : 'This channel is no longer allowed.')
      return
    }
    const mentioned = collectMentionedUsers(ctx)
    const repliedTo = ctx.isGroup ? quotedParticipant(ctx) : null
    const rawTargets = mentioned.length > 0 ? mentioned : (repliedTo ? [repliedTo] : [])
    const targets = await canonicalUsers(ctx, rawTargets)
    if (targets.length > 0) {
      if (!ctx.isGroup) {
        await ctx.reply('.allow @person works in groups only.')
        return
      }
      const results = []
      for (const jid of targets) results.push(await toggleAllow(ctx, 'user', jid))
      const on = results.filter(Boolean).length
      const off = results.length - on
      const parts = []
      if (on > 0) parts.push(`Allowed ${on} person(s) in this group.`)
      if (off > 0) parts.push(`Disallowed ${off} person(s) in this group.`)
      await ctx.reply(parts.join(' '))
      return
    }
    if (ctx.isGroup) {
      const allowed = await toggleAllow(ctx, 'group', toUserJid(ctx.chatJid))
      await ctx.reply(allowed
        ? 'This group is now allowed. The bot will reply to all members here.'
        : 'This group is no longer allowed.')
    } else {
      const allowed = await toggleAllow(ctx, 'user', toUserJid(ctx.chatJid))
      await ctx.reply(allowed
        ? 'You are now allowed. The bot will reply to you here.'
        : 'You are no longer allowed.')
    }
  }
}
