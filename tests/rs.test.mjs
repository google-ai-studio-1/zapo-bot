import assert from 'node:assert/strict'
import rs from '../plugins/rs.js'

const replies = []
const sends = []
const stickerMessage = {
  url: 'https://mmg.whatsapp.net/sticker',
  directPath: '/sticker',
  mediaKey: new Uint8Array(32),
  mimetype: 'image/webp',
  isAnimated: true,
  width: 512,
  height: 512
}

function makeCtx({ args, message, chatJid = '120363999@g.us' }) {
  return {
    args,
    chatJid,
    senderJids: ['628111@s.whatsapp.net'],
    event: { message },
    client: {
      message: { send: async (jid, content, options) => { sends.push({ jid, content, options }); return { id: 'x1' } } },
      newsletter: {}
    },
    logger: { warn() {} },
    reply: async (text) => { replies.push(text) }
  }
}

await rs.execute(makeCtx({
  args: ['save'],
  message: { extendedTextMessage: { text: '.rs save', contextInfo: { stanzaId: 'S1', quotedMessage: { stickerMessage } } } }
}))
assert.equal(replies.at(-1), 'Sticker saved (1/20). Reply to a message with .rs to react with it.')

await rs.execute(makeCtx({
  args: [],
  message: { extendedTextMessage: { text: '.rs', contextInfo: { stanzaId: 'ABC123', participant: '628222@s.whatsapp.net', quotedMessage: { conversation: 'halo' } } } }
}))
assert.equal(sends.length, 1)
const association = sends[0].content.messageContextInfo.messageAssociation
assert.equal(association.associationType, 11)
assert.equal(association.parentMessageKey.id, 'ABC123')
assert.equal(association.parentMessageKey.participant, '628222@s.whatsapp.net')
assert.equal(sends[0].content.associatedChildMessage.message.stickerMessage.isAnimated, true)
assert.equal(sends[0].options.additionalAttributes.type, 'text')
assert.equal(replies.at(-1), 'Reacted with your saved sticker.')

await rs.execute(makeCtx({
  args: ['save'],
  chatJid: '120363123@newsletter',
  message: { extendedTextMessage: { text: '.rs save', contextInfo: { stanzaId: 'S1', quotedMessage: { stickerMessage } } } }
}))
assert.equal(replies.at(-1), 'This command only works in a group or private chat.')


sends.length = 0
await rs.execute(makeCtx({
  args: ['20'],
  message: { extendedTextMessage: { text: '.rs 20', contextInfo: { stanzaId: 'ABC123', participant: '628222@s.whatsapp.net', quotedMessage: { conversation: 'halo' } } } }
}))
assert.equal(sends.length, 20, 'repeat: expected the same sticker sent 20 times')
assert.equal(replies.at(-1), 'Reacted with 20 stickers.')

await rs.execute(makeCtx({
  args: ['save'],
  message: { extendedTextMessage: { text: '.rs save', contextInfo: { stanzaId: 'S2', quotedMessage: { stickerMessage } } } }
}))
assert.equal(replies.at(-1), 'Sticker saved (2/20). Reply to a message with .rs to react with it.')

sends.length = 0
await rs.execute(makeCtx({
  args: [],
  message: { extendedTextMessage: { text: '.rs', contextInfo: { stanzaId: 'ABC123', participant: '628222@s.whatsapp.net', quotedMessage: { conversation: 'halo' } } } }
}))
assert.equal(sends.length, 2, 'multi: expected both saved stickers sent')

sends.length = 0
await rs.execute(makeCtx({
  args: ['5'],
  message: { extendedTextMessage: { text: '.rs 5', contextInfo: { stanzaId: 'ABC123', participant: '628222@s.whatsapp.net', quotedMessage: { conversation: 'halo' } } } }
}))
assert.equal(sends.length, 0, 'multi count: expected no send')
assert.equal(replies.at(-1), 'A repeat count only works when exactly one sticker is saved.')

console.log('rs tests passed')
