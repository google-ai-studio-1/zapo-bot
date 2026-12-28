import { proto } from 'zapo-js'
import { isNewsletterJid } from '../src/chatSend.js'

export default {
  name: 'menu',
  description: 'Show the command catalog',
  usage: '.menu',
  async execute(ctx) {
    const plugins = [...ctx.plugins.values()]
    if (isNewsletterJid(ctx.chatJid)) {
      const lines = plugins.map((plugin) => `.${plugin.name}`)
      await ctx.client.newsletter.send(ctx.chatJid, `Command Catalog\n\n${lines.join('\n')}`)
      return
    }
    const rows = plugins.map((plugin) => ({
      rowId: `cmd:${plugin.name}`,
      title: `.${plugin.name}`
    }))
    await ctx.client.message.send(ctx.chatJid, {
      listMessage: {
        title: 'Command Catalog',
        description: 'Press the button below to see all commands.',
        buttonText: 'View Commands',
        footerText: 'Zapo Bot',
        listType: proto.Message.ListMessage.ListType.SINGLE_SELECT,
        sections: [{ title: 'Commands', rows }]
      }
    })
  },
  async handleSelect(ctx, rowId) {
    const name = rowId.replace(/^cmd:/, '')
    const target = ctx.plugins.get(name)
    if (!target) return
    await ctx.reply(`.${target.name}\nUsage: ${target.usage}`)
  }
}
