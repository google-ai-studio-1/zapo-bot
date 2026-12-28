import { extractText } from '../src/message.js'
import { editChatMessage, sendToChat } from '../src/chatSend.js'

let waClient = null
let logger = null
const streams = new Map()

function logError(message) {
  try { logger?.error(message) } catch {}
}

function logWarn(message) {
  try { logger?.warn(message) } catch {}
}

function jidUser(jid) {
  return typeof jid === 'string' ? jid.split('@')[0] : ''
}

function isMetaAiJid(jid, botJids) {
  if (!jid) return false
  if (botJids.includes(jid)) return true
  const user = jidUser(jid)
  return user !== '' && botJids.some((candidate) => jidUser(candidate) === user)
}

async function deliverAnswer(pending) {
  const answer = pending.text.trim() ? pending.text : 'Meta AI did not return an answer.'
  if (!pending.ackMessageId && pending.ackPromise) {
    try {
      await pending.ackPromise
    } catch {}
  }
  if (pending.ackMessageId && waClient) {
    const credentials = typeof waClient.getCredentials === 'function' ? waClient.getCredentials() : null
    const participant = credentials?.meLid ?? credentials?.meJid
    try {
      await editChatMessage(waClient, pending.chatJid, pending.ackMessageId, answer, participant)
      return
    } catch (error) {
      logError('Editing Meta AI ack failed, sending as a new message: ' + error.message)
    }
  }
  await sendToChat(waClient, pending.chatJid, answer)
}

function mergeChunkText(current, next) {
  if (!next) return current
  if (!current) return next
  if (next.startsWith(current)) return next
  if (current.startsWith(next)) return current
  return current + next
}

function handleChunk(event) {
  const pending = streams.get(event.targetMessageId)
  if (!pending) return
  const edited = event.message?.protocolMessage?.editedMessage
  const source = edited ?? event.message
  const text = extractText(source) ?? ''
  if (!text && source && typeof source === 'object') {
    pending.emptyKeys = Object.keys(source)
  }
  pending.text = mergeChunkText(pending.text, text)
  if (event.editType === 'last' || event.editType === 'full') {
    if (pending.text.trim()) {
      streams.delete(event.targetMessageId)
      void deliverAnswer(pending).catch((error) => logError('Delivering Meta AI answer failed: ' + error.message))
    } else {
      logWarn('Meta AI stream completed with no text, empty chunk keys: ' + JSON.stringify(pending.emptyKeys))
    }
  }
}

function handleMessage(event) {
  if (streams.size === 0) return
  if (event.key?.fromMe) return
  const sender = event.key?.participant ?? event.key?.remoteJid
  const chat = event.key?.remoteJid
  for (const [id, pending] of streams) {
    const botJids = pending.botJids ?? []
    if (!isMetaAiJid(sender, botJids) && !isMetaAiJid(chat, botJids)) continue
    const text = extractText(event.message) ?? ''
    if (!text.trim()) continue
    streams.delete(id)
    pending.text = text
    void deliverAnswer(pending).catch((error) => logError('Delivering Meta AI answer failed: ' + error.message))
    return
  }
}

export default {
  name: 'meta',
  description: 'Ask Meta AI a question and get the answer back',
  usage: '.meta <question>',
  setClient(client, nextLogger) {
    if (client && client !== waClient) {
      try { client.on('message_bot_chunk', handleChunk) } catch {}
      try { client.on('message', handleMessage) } catch {}
    }
    waClient = client
    logger = nextLogger
  },
  async execute(ctx) {
    if (!ctx.isOwner) {
      await ctx.reply('Only the owner can use this command.')
      return
    }
    const question = ctx.args.join(' ').trim()
    if (!question) {
      await ctx.reply('Usage: .meta <question>')
      return
    }
    let bots
    try {
      bots = await ctx.client.bot.listBots()
    } catch (error) {
      ctx.logger?.warn('could not list bots', { message: error.message })
      await ctx.reply('Could not load the bot list.')
      return
    }
    const bot = bots.find((entry) => entry.isDefault)
    if (!bot) {
      await ctx.reply('No default bot found. Run .lb to see the available bots.')
      return
    }
    let result
    try {
      result = await ctx.client.bot.sendPrompt(bot.fbidJid, question)
    } catch (error) {
      ctx.logger?.warn('meta prompt failed', { message: error.message })
      await ctx.reply('Could not ask Meta AI (' + error.message + ').')
      return
    }
    if (!result?.id) {
      await ctx.reply('Could not ask Meta AI.')
      return
    }
    const pending = { chatJid: ctx.chatJid, text: '', ackMessageId: null, ackPromise: null, emptyKeys: null, botJids: [bot.jid, bot.fbidJid].filter(Boolean) }
    streams.set(result.id, pending)
    pending.ackPromise = ctx.reply('Asking Meta AI...').then((ack) => {
      pending.ackMessageId = ack?.id ?? null
      return ack
    }).catch((error) => {
      ctx.logger?.warn('meta ack failed', { message: error.message })
      return null
    })
  }
}
