import { resolveMetaAiBotJid } from '../src/metaAiBot.js'

function normalizeJid(jid) {
  if (typeof jid !== 'string' || !jid.includes('@')) return null
  const [user, server] = jid.split('@')
  const bareUser = user.split(':')[0]
  return bareUser && server ? `${bareUser}@${server}` : null
}

function selfJids(client) {
  const set = new Set()
  try {
    const credentials = client?.getCredentials?.()
    for (const jid of [credentials?.meJid, credentials?.meLid]) {
      const normalized = normalizeJid(jid)
      if (normalized) set.add(normalized)
    }
  } catch {}
  return set
}

function isSelf(participant, self) {
  return [participant?.jid, participant?.lid, participant?.phoneNumber]
    .some((jid) => {
      const normalized = normalizeJid(jid)
      return normalized && self.has(normalized)
    })
}

export default {
  name: 'ama',
  description: 'Add Meta AI as a member of this group',
  usage: '.ama (inside a group)',
  async execute(ctx) {
    if (!ctx.isGroup) {
      await ctx.reply('This command only works inside a group.')
      return
    }
    let metadata
    try {
      metadata = await ctx.client.group.queryGroupMetadata(ctx.chatJid)
    } catch (error) {
      ctx.logger?.warn('could not load group metadata for .ama', { message: error.message })
      await ctx.reply('Could not check whether I may add members to this group.')
      return
    }
    const self = selfJids(ctx.client)
    const me = (metadata?.participants ?? []).find((participant) => isSelf(participant, self))
    const canAdd = metadata?.memberAddMode !== 'admin_add' || me?.isAdmin || me?.isSuperAdmin
    if (!canAdd) {
      await ctx.reply('I do not have permission to add members to this group. Make the bot an admin, or allow all members to add people.')
      return
    }
    let botJid
    try {
      botJid = await resolveMetaAiBotJid(ctx.client)
    } catch (error) {
      ctx.logger?.warn('could not list bots for .ama', { message: error.message })
      await ctx.reply('Could not load the bot list.')
      return
    }
    if (!botJid) {
      await ctx.reply('No default bot found. Run .lb to see the available bots.')
      return
    }
    const already = (metadata?.participants ?? []).some((participant) =>
      [participant?.jid, participant?.lid, participant?.phoneNumber]
        .some((jid) => normalizeJid(jid) === normalizeJid(botJid)))
    if (already) {
      await ctx.reply('Meta AI is already a member of this group.')
      return
    }
    let results
    try {
      results = await ctx.client.group.addParticipants(ctx.chatJid, [botJid])
    } catch (error) {
      ctx.logger?.warn('adding Meta AI to group failed', { message: error.message })
      await ctx.reply('Could not add Meta AI to this group (' + error.message + ').')
      return
    }
    const result = results?.[0]
    const approvalRequired = Boolean(metadata?.membershipApprovalEnabled) && !me?.isAdmin && !me?.isSuperAdmin
    if (result?.status === 'ok') {
      if (approvalRequired) {
        let fresh = null
        try {
          fresh = await ctx.client.group.queryGroupMetadata(ctx.chatJid)
        } catch {}
        const joined = (fresh?.participants ?? []).some((participant) =>
          [participant?.jid, participant?.lid, participant?.phoneNumber]
            .some((jid) => normalizeJid(jid) === normalizeJid(botJid)))
        if (!joined) {
          await ctx.reply('Meta AI is waiting for an admin to approve it joining this group.')
          return
        }
      }
      await ctx.reply('Meta AI has been added to this group.')
      return
    }
    if (result?.code === 421) {
      await ctx.reply('Meta AI is waiting for an admin to approve it joining this group.')
      return
    }
    if (approvalRequired) {
      let pending = []
      try {
        pending = await ctx.client.group.queryMembershipApprovalRequests(ctx.chatJid)
      } catch {}
      const waiting = (pending ?? []).some((request) =>
        [request?.jid, request?.lid, request?.phoneNumber, request?.participantJid]
          .some((jid) => normalizeJid(jid) === normalizeJid(botJid)))
      if (waiting) {
        await ctx.reply('Meta AI is waiting for an admin to approve it joining this group.')
        return
      }
    }
    if (result?.code === 409) {
      await ctx.reply('Meta AI is already a member of this group.')
      return
    }
    ctx.logger?.warn('adding Meta AI to group was refused', { code: result?.code, status: result?.status })
    await ctx.reply('Could not add Meta AI to this group' + (result?.code ? ' (error ' + result.code + ')' : '') + '.')
  }
}
