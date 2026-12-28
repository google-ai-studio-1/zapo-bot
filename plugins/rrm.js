import { sendToChat } from '../src/chatSend.js'
import { isSendableProto, resolveResendProto } from '../src/resendRaw.js'

export default {
  name: 'rrm',
  description: 'Resend the raw message from a .erm output as the original message (owner only)',
  usage: '.rrm (reply to a .erm message)',
  async execute(ctx) {
    if (!ctx.isOwner) {
      await ctx.reply('Only the owner can use this command.')
      return
    }
    const resolved = resolveResendProto(ctx.event)
    if (resolved.error === 'usage') {
      await ctx.reply('Reply to a .erm message with .rrm, or send .rrm followed by the raw JSON.')
      return
    }
    if (resolved.error || !isSendableProto(resolved.message)) {
      await ctx.reply('That is not a valid raw message.')
      return
    }
    try {
      await sendToChat(ctx.client, ctx.chatJid, resolved.message)
    } catch (error) {
      ctx.logger?.warn('could not resend raw message', { message: error.message })
      await ctx.reply('Could not resend that raw message.')
    }
  }
}
