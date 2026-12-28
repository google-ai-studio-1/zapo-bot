export default {
  name: 'self',
  description: 'Turn self-only mode on or off',
  usage: '.self on | .self off',
  async execute(ctx) {
    if (!ctx.isOwner) {
      await ctx.reply('Only the owner can use this command.')
      return
    }
    const arg = (ctx.args[0] || '').toLowerCase()
    if (arg !== 'on' && arg !== 'off') {
      await ctx.reply('Usage: .self on | .self off')
      return
    }
    await ctx.db.setSelfMode(arg)
    await ctx.reply(`Self mode is now ${arg}.`)
  }
}
