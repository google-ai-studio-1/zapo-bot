export default {
  name: 'lb',
  description: 'List the bots available to this account, including Meta AI',
  usage: '.lb',
  async execute(ctx) {
    let bots
    try {
      bots = await ctx.client.bot.listBots()
    } catch (error) {
      ctx.logger?.warn('could not list bots', { message: error.message })
      await ctx.reply('Could not load the bot list.')
      return
    }
    if (bots.length === 0) {
      await ctx.reply('No bots are available for this account.')
      return
    }
    await ctx.reply(bots.map((bot) => {
      let line = bot.jid
      if (bot.section) line += ` [${bot.section}]`
      if (bot.isDefault) line += ' (default)'
      return line
    }).join('\n'))
  }
}
