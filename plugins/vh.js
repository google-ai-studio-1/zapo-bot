import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { extractQuotedMessage, extractRawQuotedMessage, unwrapMessage } from '../src/message.js'
import { downloadMediaToFile } from '../src/newsletterMedia.js'
import { buildHtmlEditMessage, buildHtmlMessage, isHtmlDocument } from '../src/htmlMessage.js'
import { resolveMetaAiBotJid } from '../src/metaAiBot.js'

function isViewOnce(message) {
  if (!message || typeof message !== 'object') return false
  if (message.viewOnceMessage || message.viewOnceMessageV2 || message.viewOnceMessageV2Extension) {
    return true
  }
  return unwrapMessage(message)?.documentMessage?.viewOnce === true
}

function findDocument(event) {
  const direct = unwrapMessage(event.message)
  if (direct?.documentMessage) {
    return { source: direct, document: direct.documentMessage, raw: event.message }
  }
  const quoted = extractQuotedMessage(event.message)
  if (quoted?.documentMessage) {
    return { source: quoted, document: quoted.documentMessage, raw: extractRawQuotedMessage(event.message) }
  }
  return null
}

export default {
  name: 'vh',
  description: 'Run a replied .html document as an HTML message in the chat',
  usage: '.vh (reply to an .html document, or send an .html document with .vh as its caption)',
  async execute(ctx) {
    if (ctx.chatJid.endsWith('@newsletter')) {
      await ctx.reply('Channels do not support HTML messages. Use .vh in a chat or group.')
      return
    }
    if (ctx.args.length > 0) {
      await ctx.reply('Usage: .vh. Reply to an .html document, or send an .html document with .vh as its caption.')
      return
    }
    const found = findDocument(ctx.event)
    if (!found) {
      await ctx.reply('Reply to an .html document with .vh, or send an .html document with .vh as its caption.')
      return
    }
    if (isViewOnce(found.raw)) {
      await ctx.reply('View once documents cannot be run as HTML.')
      return
    }
    if (!isHtmlDocument(found.document)) {
      await ctx.reply('That document is not HTML. Send a document with a text/html mimetype or an .html file name.')
      return
    }
    const dir = await mkdtemp(join(tmpdir(), 'vh-'))
    const filePath = join(dir, 'input')
    try {
      let bytes
      try {
        await downloadMediaToFile(ctx.client, found.source, filePath)
        bytes = await readFile(filePath)
      } catch (error) {
        ctx.logger?.warn('vh document download failed', { message: error.message })
        await ctx.reply('Could not download that document. It may have expired.')
        return
      }
      const html = bytes.toString('utf8')
      if (!html.trim()) {
        await ctx.reply('That HTML document is empty.')
        return
      }
      const fileName = typeof found.document.fileName === 'string' && found.document.fileName.trim()
        ? found.document.fileName.trim()
        : 'document.html'
      let botJid
      try {
        botJid = await resolveMetaAiBotJid(ctx.client)
      } catch (error) {
        ctx.logger?.warn('could not list bots for .vh', { message: error.message })
      }
      if (!botJid) {
        await ctx.reply('Could not load the bot list.')
        return
      }
      const message = buildHtmlMessage(html, fileName, botJid)
      let sent
      try {
        sent = await ctx.client.message.send(ctx.chatJid, message, { quote: ctx.event })
      } catch (error) {
        ctx.logger?.warn('vh html send failed', { message: error.message })
        await ctx.reply('Could not send that HTML message.')
        return
      }
      if (sent?.id) {
        try {
          await ctx.client.message.send(
            ctx.chatJid,
            buildHtmlEditMessage(message, ctx.chatJid, sent.id)
          )
        } catch (error) {
          ctx.logger?.warn('vh html edit replay failed', { message: error.message })
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}
