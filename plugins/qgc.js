export default {
  name: 'qgc',
  description: 'Leave this group: run .qgc inside a group',
  usage: '.qgc (inside a group)',
  async execute(ctx) {
    if (!ctx.isGroup) {
      await ctx.reply('This command only works inside a group.')
      return
    }
    await ctx.reply('Leaving this group.')
    try {
      await ctx.client.group.leaveGroup([ctx.chatJid])
    } catch (error) {
      ctx.logger?.warn('group leave failed', { message: error.message })
      await ctx.reply('Could not leave the group (' + error.message + ').')
    }
  }
}
