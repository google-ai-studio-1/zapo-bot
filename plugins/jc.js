import { extractInviteCode } from '../src/inviteCode.js'

export default {
  name: 'jc',
  description: 'Join a channel via its link: .jc https://whatsapp.com/channel/<code>',
  usage: '.jc <channel link or code>',
  async execute(ctx) {
    const code = extractInviteCode(ctx.args.join(' '))
    if (!code) {
      await ctx.reply('Send the channel link: .jc https://whatsapp.com/channel/<code>')
      return
    }
    let info = null
    try {
      info = await ctx.client.newsletter.fetchByInvite(code)
    } catch (error) {
      const message = String(error?.message ?? '')
      if (/404|not.?found|no envelope/i.test(message)) {
        await ctx.reply('That channel link is invalid or expired. Ask the channel admin for a fresh link.')
        return
      }
      ctx.logger?.warn('channel fetch failed', { message: error.message })
      await ctx.reply('Could not look up that channel (' + message + '). Try again.')
      return
    }
    const name = info?.name ?? null
    if (!info?.jid) {
      await ctx.reply('That channel link is invalid or expired. Ask the channel admin for a fresh link.')
      return
    }
    if (info.viewerRole === 'SUBSCRIBER' || info.viewerRole === 'ADMIN' || info.viewerRole === 'OWNER') {
      await ctx.reply('The bot already follows ' + (name ?? 'that channel') + '.')
      return
    }
    try {
      await ctx.client.newsletter.follow(info.jid)
    } catch (error) {
      const message = String(error?.message ?? '')
      if (/409|already/i.test(message)) {
        await ctx.reply('The bot already follows ' + (name ?? 'that channel') + '.')
        return
      }
      if (/404|not.?found/i.test(message)) {
        await ctx.reply('That channel link is invalid or expired. Ask the channel admin for a fresh link.')
        return
      }
      ctx.logger?.warn('channel join failed', { message: error.message })
      await ctx.reply('Could not join the channel (' + message + ').')
      return
    }
    await ctx.reply('Joined ' + (name ?? info.jid) + '.')
  }
}
