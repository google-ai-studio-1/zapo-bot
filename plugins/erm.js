import { sendToChat } from '../src/chatSend.js'
import { formatErmText } from '../src/rawMessage.js'

export default {
  name: 'erm',
  description: 'Extract the quoted proto of a replied message in real time, storing nothing (owner only)',
  usage: '.erm (reply to a message)',
  async execute(ctx) {
    if (!ctx.isOwner) {
      await ctx.reply('Only the owner can use this command.')
      return
    }
    await sendToChat(ctx.client, ctx.chatJid, formatErmText(ctx.event), { quote: ctx.event })
  }
}
