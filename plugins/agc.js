export default {
  name: 'agc',
  description: 'List all groups the bot joined, with their JIDs',
  usage: '.agc',
  async execute(ctx) {
    let groups
    try {
      groups = await ctx.client.group.queryAllGroups()
    } catch (error) {
      ctx.logger?.warn('could not list groups', { message: error.message })
      await ctx.reply('Could not load the group list.')
      return
    }
    if (groups.length === 0) {
      await ctx.reply('The bot has not joined any group.')
      return
    }
    await ctx.reply(groups.map((group) => `${group.subject || group.jid} (${group.jid})`).join('\n'))
  }
}
