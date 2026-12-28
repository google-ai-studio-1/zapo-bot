import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import meta from '../plugins/meta.js'

const replies = []
const sends = []
let bots = []
let listError = null
let promptError = null
let promptId = 'prompt-1'

class FakeClient extends EventEmitter {
  constructor() {
    super()
    this.bot = {
      listBots: async () => {
        if (listError) throw listError
        return bots
      },
      sendPrompt: async (to, question) => {
        sends.push({ kind: 'prompt', to, question })
        if (promptError) throw promptError
        return { id: promptId }
      }
    }
    this.message = {
      send: async (chatJid, text, options) => {
        sends.push({ kind: 'send', chatJid, text, options })
        return { id: 'sent-1' }
      }
    }
  }

  getCredentials() {
    return { meJid: '6281@s.whatsapp.net', meLid: 'lid-1@lid' }
  }
}

const client = new FakeClient()
const warns = []
meta.setClient(client, { info() {}, warn: (message) => warns.push(message), error() {} })

function makeCtx(args, isOwner = true) {
  return {
    args,
    isOwner,
    chatJid: 'chat-1',
    client,
    logger: { warn() {} },
    reply: async (text) => {
      replies.push(text)
      return { id: 'ack-1' }
    }
  }
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

const metaAi = { jid: '13135550002@s.whatsapp.net', fbidJid: '867051314767696@bot', personaId: '867051314767696$x', isDefault: true, section: 'All' }
const other = { jid: '1807055946647696@bot', fbidJid: '1807055946647696@bot', personaId: '1807055946647696$x', isDefault: false }

bots = [other, metaAi]
await meta.execute(makeCtx(['test']))
assert.deepEqual(sends, [{ kind: 'prompt', to: '867051314767696@bot', question: 'test' }], 'prompt went to the PN jid instead of the fbidJid')
assert.deepEqual(replies, ['Asking Meta AI...'])

client.emit('message_bot_chunk', { targetMessageId: 'prompt-1', editType: 'first', message: { richResponseMessage: { submessages: [{ messageType: 2, messageText: 'Hello' }] } } })
await flush()
assert.equal(sends.length, 1, 'first chunk delivered the answer early')

client.emit('message_bot_chunk', { targetMessageId: 'prompt-1', editType: 'last', message: { richResponseMessage: { submessages: [{ messageType: 2, messageText: ' world' }] } } })
await flush()
assert.deepEqual(sends[1], { kind: 'send', chatJid: 'chat-1', text: 'Hello world', options: { editKey: { id: 'ack-1', participant: 'lid-1@lid' } } })

replies.length = 0
sends.length = 0
promptId = 'prompt-ext'
bots = [other, metaAi]
await meta.execute(makeCtx(['tes']))
assert.deepEqual(replies, ['Asking Meta AI...'])
client.emit('message_bot_chunk', { targetMessageId: 'prompt-ext', editType: 'first', message: { richResponseMessage: { submessages: [{ messageType: 2, messageText: 'Tes ' }] } } })
await flush()
assert.equal(sends.length, 1, 'extendedTextMessage first chunk delivered the answer early')
client.emit('message_bot_chunk', { targetMessageId: 'prompt-ext', editType: 'last', message: { richResponseMessage: { submessages: [{ messageType: 2, messageText: 'Tes diterima!' }] } } })
await flush()
assert.deepEqual(sends[1], { kind: 'send', chatJid: 'chat-1', text: 'Tes diterima!', options: { editKey: { id: 'ack-1', participant: 'lid-1@lid' } } })

replies.length = 0
sends.length = 0
await meta.execute(makeCtx(['test'], false))
assert.deepEqual(replies, ['Only the owner can use this command.'])
assert.equal(sends.length, 0, 'non-owner still listed bots')

replies.length = 0
await meta.execute(makeCtx([]))
assert.deepEqual(replies, ['Usage: .meta <question>'])
assert.equal(sends.length, 0, 'no question still listed bots')

replies.length = 0
listError = new Error('network down')
await meta.execute(makeCtx(['test']))
assert.deepEqual(replies, ['Could not load the bot list.'])
listError = null

replies.length = 0
bots = [other]
await meta.execute(makeCtx(['test']))
assert.deepEqual(replies, ['No default bot found. Run .lb to see the available bots.'])
assert.equal(sends.length, 0, 'no default bot still sent a prompt')

replies.length = 0
bots = [metaAi]
promptError = new Error('bot dropped it')
await meta.execute(makeCtx(['test']))
assert.deepEqual(replies, ['Could not ask Meta AI (bot dropped it).'])
promptError = null

replies.length = 0
sends.length = 0
promptId = 'prompt-2'
bots = [metaAi]
await meta.execute(makeCtx(['test']))
assert.deepEqual(replies, ['Asking Meta AI...'])
client.emit('message_bot_chunk', { targetMessageId: 'prompt-2', editType: 'full', message: { protocolMessage: { editedMessage: { reactionMessage: {} } } } })
await flush()
assert.equal(sends.length, 1, 'empty chunk delivered the fallback before the finished message could arrive')
assert.ok(warns.some((message) => message.includes('reactionMessage')), 'empty stream did not log the chunk keys for diagnosis')
client.emit('message', { key: { fromMe: false, remoteJid: '13135550002@s.whatsapp.net' }, message: { richResponseMessage: { submessages: [{ messageType: 2, messageText: 'Glad you think so!' }] } } })
await flush()
assert.deepEqual(sends[1], { kind: 'send', chatJid: 'chat-1', text: 'Glad you think so!', options: { editKey: { id: 'ack-1', participant: 'lid-1@lid' } } })

replies.length = 0
sends.length = 0
promptId = 'prompt-3'
await meta.execute(makeCtx(['cool']))
assert.deepEqual(replies, ['Asking Meta AI...'])
client.emit('message', { key: { fromMe: false, remoteJid: '628999@s.whatsapp.net' }, message: { conversation: 'not meta' } })
await flush()
assert.equal(sends.length, 1, 'message from another sender answered the prompt')
client.emit('message', { key: { fromMe: true, remoteJid: '13135550002@s.whatsapp.net' }, message: { conversation: 'cool' } })
await flush()
assert.equal(sends.length, 1, 'own prompt echo answered the prompt')
client.emit('message', { key: { fromMe: false, remoteJid: '13135550002@s.whatsapp.net' }, message: { secretEncryptedMessage: {} } })
await flush()
assert.equal(sends.length, 1, 'chunk stanza wrapper answered the prompt')
client.emit('message', { key: { fromMe: false, remoteJid: '867051314767696@bot' }, message: { richResponseMessage: { submessages: [{ messageType: 2, messageText: 'Glad you think so!' }] } } })
await flush()
assert.deepEqual(sends[1], { kind: 'send', chatJid: 'chat-1', text: 'Glad you think so!', options: { editKey: { id: 'ack-1', participant: 'lid-1@lid' } } })

replies.length = 0
sends.length = 0
promptId = 'prompt-race'
bots = [metaAi]
let resolveAck
const ackDeferred = new Promise((resolve) => { resolveAck = resolve })
const raceCtx = makeCtx(['hi'])
raceCtx.reply = async (text) => {
  replies.push(text)
  return ackDeferred
}
await meta.execute(raceCtx)
assert.deepEqual(replies, ['Asking Meta AI...'])
client.emit('message_bot_chunk', { targetMessageId: 'prompt-race', editType: 'full', message: { richResponseMessage: { submessages: [{ messageType: 2, messageText: 'Hi there!' }] } } })
await flush()
await flush()
assert.equal(sends.length, 1, 'answer was sent as a new message instead of waiting for the ack to edit')
resolveAck({ id: 'ack-race' })
await flush()
await flush()
assert.equal(sends.length, 2, 'answer was not delivered after the ack resolved')
assert.deepEqual(sends[1], { kind: 'send', chatJid: 'chat-1', text: 'Hi there!', options: { editKey: { id: 'ack-race', participant: 'lid-1@lid' } } })

replies.length = 0
sends.length = 0
promptId = 'prompt-ackfail'
bots = [metaAi]
const failCtx = makeCtx(['hi'])
failCtx.reply = async (text) => {
  replies.push(text)
  throw new Error('ack send failed')
}
await meta.execute(failCtx)
assert.deepEqual(replies, ['Asking Meta AI...'])
client.emit('message_bot_chunk', { targetMessageId: 'prompt-ackfail', editType: 'full', message: { richResponseMessage: { submessages: [{ messageType: 2, messageText: 'Hi there!' }] } } })
await flush()
await flush()
assert.equal(sends.length, 2, 'answer was not delivered when the ack send failed')
assert.deepEqual(sends[1], { kind: 'send', chatJid: 'chat-1', text: 'Hi there!', options: undefined })

console.log('meta test passed')
