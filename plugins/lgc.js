export default {
  name: 'lgc',
  description: 'Get this group invite link: run .lgc inside a group',
  usage: '.lgc (inside a group)',
  async execute(ctx) {
    if (!ctx.isGroup) {
      await ctx.reply('This command only works inside a group.')
      return
    }
    let code
    try {
      code = await ctx.client.group.queryInviteCode(ctx.chatJid)
    } catch (error) {
      const message = String(error?.message ?? '')
      if (/403|not-authorized/i.test(message)) {
        await ctx.reply('I need to be a group admin to get the invite link. Make the bot an admin first.')
        return
      }
      ctx.logger?.warn('group invite code failed', { message: error.message })
      await ctx.reply('Could not get the invite link for this group.')
      return
    }
    if (!code) {
      await ctx.reply('Could not get the invite link for this group.')
      return
    }
    const link = 'https://chat.whatsapp.com/' + code
    await ctx.reply(link)
  }
}
