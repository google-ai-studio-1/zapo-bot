import { phoneArgToJid } from '../src/groupTarget.js'

export default {
  name: 'bn',
  description: 'Block a phone number: .bn <phone number>',
  usage: '.bn <phone number>',
  async execute(ctx) {
    if (!ctx.isOwner) {
      await ctx.reply('Only the owner can use this command.')
      return
    }
    if (ctx.args.length !== 1) {
      await ctx.reply('Usage: .bn <phone number>')
      return
    }
    const jid = phoneArgToJid(ctx.args[0])
    if (!jid) {
      await ctx.reply('That is not a phone number.')
      return
    }
    try {
      await ctx.client.privacy.blockUser(jid)
    } catch (error) {
      ctx.logger?.warn('block failed', { message: error.message })
      await ctx.reply('Could not block that number.')
      return
    }
    await ctx.reply(`${jid.split('@')[0]} blocked.`)
  }
}
