import { extractInviteCode } from '../src/inviteCode.js'

export default {
  name: 'jgc',
  description: 'Join a group via its invite link: .jgc https://chat.whatsapp.com/<code>',
  usage: '.jgc <invite link or code>',
  async execute(ctx) {
    const code = extractInviteCode(ctx.args.join(' '))
    if (!code) {
      await ctx.reply('Send the group invite link: .jgc https://chat.whatsapp.com/<code>')
      return
    }
    let info = null
    try {
      info = await ctx.client.group.queryGroupInviteInfo(code)
    } catch (error) {
      if (/404/.test(String(error?.message ?? ''))) {
        await ctx.reply('That invite link is invalid or expired. Ask a group admin for a fresh link.')
        return
      }
    }
    const name = info?.subject ?? null
    if (info?.hasPendingMembershipRequest) {
      await ctx.reply('The bot already asked to join ' + (name ?? 'that group') + ' and is waiting for an admin to approve it.')
      return
    }
    let result
    try {
      result = await ctx.client.group.joinGroupViaLink(code)
    } catch (error) {
      const message = String(error?.message ?? '')
      if (/409/.test(message)) {
        await ctx.reply('The bot is already a member of ' + (name ?? 'that group') + ', or already has a join request waiting for approval.')
        return
      }
      if (/404/.test(message)) {
        await ctx.reply('That invite link is invalid or expired. Ask a group admin for a fresh link.')
        return
      }
      if (/403/.test(message)) {
        await ctx.reply('WhatsApp refused the join. The bot was probably removed from this group before, or the group is full. Ask an admin to add the bot back directly.')
        return
      }
      ctx.logger?.warn('group join failed', { message: error.message })
      await ctx.reply('Could not join the group (' + message + ').')
      return
    }
    const label = name ?? result.groupJid
    if (result.status === 'pending') {
      await ctx.reply('Join request sent to ' + label + '. Waiting for an admin to approve it.')
      return
    }
    await ctx.reply('Joined ' + label + '.')
  }
}
