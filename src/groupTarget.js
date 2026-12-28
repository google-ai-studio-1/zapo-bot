import { isGroupJid, isUserJid, parsePhoneJid } from 'zapo-js'
import { isNewsletterJid } from './chatSend.js'
import { groupSendBlock } from './sendPermission.js'

const PHONE_PATTERN = /^\d{7,15}$/

export function extractGroupJidArg(args) {
  let targetJid = null
  const rest = []
  for (const arg of args) {
    if (isGroupJid(arg)) {
      if (targetJid === null) targetJid = arg
    } else {
      rest.push(arg)
    }
  }
  return { targetJid, rest }
}

export async function resolveTargetGroup(ctx, targetJid, requireGroup) {
  if (!targetJid) {
    if (requireGroup && !ctx.isGroup) {
      await ctx.reply('This command only works inside a group.')
      return null
    }
    return { targetJid: ctx.chatJid, targetName: null, isOther: false }
  }
  if (targetJid === ctx.chatJid) {
    return { targetJid, targetName: null, isOther: false }
  }
  let groups
  try {
    groups = await ctx.client.group.queryAllGroups()
  } catch (error) {
    ctx.logger?.warn('could not list groups', { message: error.message })
    await ctx.reply('Could not load the group list.')
    return null
  }
  const group = groups.find((candidate) => candidate.jid === targetJid)
  if (!group) {
    await ctx.reply('The bot is not a member of that group. Use .agc to see the groups it joined.')
    return null
  }
  const block = await groupSendBlock(ctx.client, targetJid, ctx.ownerJids ?? (ctx.ownerJid ? [ctx.ownerJid] : []), ctx.logger)
  if (block) {
    await ctx.reply(block)
    return null
  }
  return { targetJid, targetName: group.subject || targetJid, isOther: true }
}

export function phoneArgToJid(arg) {
  if (isUserJid(arg)) return arg
  if (PHONE_PATTERN.test(arg)) return parsePhoneJid(arg)
  return null
}

export async function resolveChatTarget(ctx, targetArg) {
  if (!targetArg) {
    return { targetJid: ctx.chatJid, targetName: null, isOther: false }
  }
  if (isNewsletterJid(targetArg)) {
    if (targetArg === ctx.chatJid) {
      return { targetJid: targetArg, targetName: null, isOther: false }
    }
    let metadata
    try {
      metadata = await ctx.client.newsletter.fetch(targetArg, { fetchViewerMetadata: true })
    } catch (error) {
      ctx.logger?.warn('could not load channel metadata', { message: error.message })
      await ctx.reply('Could not load that channel. Check the channel JID.')
      return null
    }
    if (metadata?.viewerRole !== 'ADMIN' && metadata?.viewerRole !== 'OWNER') {
      await ctx.reply('The bot is not an admin of that channel, so it cannot post there.')
      return null
    }
    return { targetJid: targetArg, targetName: metadata.name || targetArg, isOther: true }
  }
  if (isGroupJid(targetArg)) {
    return resolveTargetGroup(ctx, targetArg, false)
  }
  const userJid = phoneArgToJid(targetArg)
  if (!userJid) {
    await ctx.reply('That is not a group JID, channel JID or a phone number. Use .agc for groups or .ach for channels the bot joined.')
    return null
  }
  if (userJid === ctx.chatJid) {
    return { targetJid: userJid, targetName: null, isOther: false }
  }
  return { targetJid: userJid, targetName: userJid.split('@')[0], isOther: true }
}
