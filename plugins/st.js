import { randomUUID } from 'node:crypto'
import { proto } from 'zapo-js'
import { extractQuotedMessage, extractText } from '../src/message.js'
import { createShare, deleteShare, discoverShareText, setShareTitle } from '../src/sharetext.js'

const USAGE =
  'Usage: .st <text> or reply to a text message with .st\n' +
  'Options: --password <password> --slug <custom-url> --title <title>\n' +
  'Delete: .st delete <slug> <delete-key>'
const pending = new Map()
const inFlight = new Set()

function parseArgs(args) {
  const options = {}
  const rest = []
  for (let i = 0; i < args.length; i++) {
    if (['--password', '--slug', '--title'].includes(args[i]) && args[i + 1]) {
      options[args[i].slice(2)] = args[++i]
    } else {
      rest.push(args[i])
    }
  }
  return { options, text: rest.join(' ') }
}

async function sendList(ctx, title, description, buttonText, sections) {
  await ctx.client.message.send(
    ctx.chatJid,
    {
      listMessage: {
        title,
        description,
        buttonText,
        footerText: 'sharetext.io',
        listType: proto.Message.ListMessage.ListType.SINGLE_SELECT,
        sections
      }
    },
    { quote: ctx.event }
  )
}

export default {
  name: 'st',
  description: 'Share text via sharetext.io, pick expiration and syntax from a list',
  usage: '.st <text>',
  async execute(ctx) {
    if (ctx.chatJid.endsWith('@newsletter')) {
      await ctx.reply('Channels do not support choice lists. Use .st in a chat or group.')
      return
    }
    if (ctx.args[0] === 'delete') {
      const [, slug, deleteKey] = ctx.args
      if (!slug || !deleteKey) {
        await ctx.reply(USAGE)
        return
      }
      try {
        const config = await discoverShareText()
        const result = await deleteShare(config, slug, deleteKey)
        await ctx.reply(result?.success ? `Share ${slug} deleted.` : `Could not delete share ${slug}: ${result?.error ?? 'unknown error'}`)
      } catch (error) {
        ctx.logger?.warn('st delete failed', { err: error })
        await ctx.reply(`Could not delete that share: ${error.message}`)
      }
      return
    }
    const { options, text: argText } = parseArgs(ctx.args)
    const quoted = extractQuotedMessage(ctx.event.message)
    const text = argText || (quoted ? extractText(quoted) : '')
    if (!text?.trim()) {
      await ctx.reply(USAGE)
      return
    }
    let config
    try {
      config = await discoverShareText()
    } catch (error) {
      ctx.logger?.warn('st discovery failed', { err: error })
      await ctx.reply(`Could not read sharetext.io options right now: ${error.message}`)
      return
    }
    for (const [id, entry] of pending) {
      if (entry.chatJid === ctx.chatJid && entry.senderJid === ctx.senderJid) pending.delete(id)
    }
    const pendingId = randomUUID()
    pending.set(pendingId, { chatJid: ctx.chatJid, senderJid: ctx.senderJid, text, options, config, expiry: null })
    try {
      await sendList(ctx, 'ShareText', 'Pick how long the share stays up.', 'Expiration', [
        {
          title: 'Expiration',
          rows: config.expiry.map((option) => ({
            rowId: `st:${pendingId}:expiry:${option.value}`,
            title: option.label
          }))
        }
      ])
    } catch (error) {
      pending.delete(pendingId)
      ctx.logger?.warn('st list send failed', { err: error })
      await ctx.reply('Could not send the expiration list. Try again in a moment.')
    }
  },
  async handleSelect(ctx, rowId) {
    const match = rowId.match(/^st:([0-9a-f-]{36}):(expiry|syntax):(.+)$/)
    if (!match) return
    const entry = pending.get(match[1])
    if (!entry || entry.chatJid !== ctx.chatJid) {
      await ctx.reply('That share option has expired. Send .st again.')
      return
    }
    if (match[2] === 'expiry') {
      entry.expiry = match[3]
      const rows = [
        { rowId: `st:${match[1]}:syntax:none`, title: 'No syntax highlighting' },
        ...entry.config.languages.map((language) => ({
          rowId: `st:${match[1]}:syntax:${language.value}`,
          title: language.label
        }))
      ]
      try {
        await sendList(ctx, 'ShareText', 'Pick syntax highlighting, or none for plain text and Markdown.', 'Syntax', [
          { title: 'Syntax', rows }
        ])
      } catch (error) {
        ctx.logger?.warn('st syntax list failed', { err: error })
        await ctx.reply('Could not send the syntax list. Send .st again.')
      }
      return
    }
    if (inFlight.has(match[1])) return
    inFlight.add(match[1])
    try {
      const config = await discoverShareText()
      const share = await createShare(config, {
        text: entry.text,
        expiry: entry.expiry,
        language: match[3] === 'none' ? null : match[3],
        password: entry.options.password,
        customSlug: entry.options.slug
      })
      pending.delete(match[1])
      let titleNote = ''
      if (entry.options.title) {
        try {
          await setShareTitle(config, share.slug, entry.options.title)
        } catch (error) {
          titleNote = `\nTitle was not set: ${error.message}`
        }
      }
      const expiryLabel = config.expiry.find((option) => option.value === entry.expiry)?.label ?? entry.expiry
      await ctx.reply(
        `${share.url}\nExpires: ${expiryLabel} (${new Date(share.expiresAt).toISOString()})\n` +
          `Delete: .st delete ${share.slug} ${share.deleteKey}${titleNote}`
      )
    } catch (error) {
      ctx.logger?.warn('st create failed', { err: error })
      await ctx.reply(`ShareText refused that share: ${error.message}`)
    } finally {
      inFlight.delete(match[1])
    }
  }
}
