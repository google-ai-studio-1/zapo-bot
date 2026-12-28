export default {
  name: 'ach',
  description: 'List all channels the bot joined, with their JIDs',
  usage: '.ach',
  async execute(ctx) {
    let channels
    try {
      channels = await ctx.client.newsletter.listSubscribed()
    } catch (error) {
      ctx.logger?.warn('could not list channels', { message: error.message })
      await ctx.reply('Could not load the channel list.')
      return
    }
    if (channels.length === 0) {
      await ctx.reply('The bot has not joined any channel.')
      return
    }
    await ctx.reply(channels.map((channel) => `${channel.name || channel.jid} (${channel.jid})`).join('\n'))
  }
}
