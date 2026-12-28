import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isNewsletterJid } from '../src/chatSend.js'
import { buildCodeMessage } from '../src/codeMessage.js'
import { buildHtmlEditMessage } from '../src/htmlMessage.js'
import { resolveMetaAiBotJid } from '../src/metaAiBot.js'

const NAME_PATTERN = /^[A-Za-z0-9_]+$/

export default {
  name: 'export',
  description: 'Send a command plugin file as a code block',
  usage: '.export <name>',
  async execute(ctx) {
    if (isNewsletterJid(ctx.chatJid)) {
      await ctx.reply('Channels do not support code block messages. Use .export in a chat or group.')
      return
    }
    const name = (ctx.args[0] || '').toLowerCase()
    if (!NAME_PATTERN.test(name)) {
      await ctx.reply('Invalid plugin name. Use letters, digits, or underscore only.')
      return
    }
    const target = ctx.plugins.get(name)
    if (!target) {
      const available = [...ctx.plugins.keys()].sort().join(', ')
      await ctx.reply(`Unknown plugin: ${name}. Available plugins: ${available}`)
      return
    }
    let code
    try {
      code = await readFile(join(ctx.pluginsDir, target.file), 'utf8')
    } catch (error) {
      ctx.logger?.warn('export plugin read failed', { message: error.message })
      await ctx.reply('Could not read that plugin file.')
      return
    }
    let botJid
    try {
      botJid = await resolveMetaAiBotJid(ctx.client)
    } catch (error) {
      ctx.logger?.warn('could not list bots for .export', { message: error.message })
    }
    if (!botJid) {
      await ctx.reply('Could not load the bot list.')
      return
    }
    const message = buildCodeMessage(code, { language: 'javascript', title: target.file, botJid })
    let sent
    try {
      sent = await ctx.client.message.send(ctx.chatJid, message, { quote: ctx.event })
    } catch (error) {
      ctx.logger?.warn('export code block send failed', { message: error.message })
      await ctx.reply('Could not send that code block.')
      return
    }
    if (sent?.id) {
      try {
        await ctx.client.message.send(
          ctx.chatJid,
          buildHtmlEditMessage(message, ctx.chatJid, sent.id)
        )
      } catch (error) {
        ctx.logger?.warn('export code block edit replay failed', { message: error.message })
      }
    }
  }
}
