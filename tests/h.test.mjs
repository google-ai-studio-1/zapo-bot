import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import h from '../plugins/h.js'

const source = readFileSync(new URL('../plugins/h.js', import.meta.url), 'utf8')
for (const banned of ['STRUCTURED_KEYS', 'POLL_FIELDS', 'findMedia', 'findStructured', 'imageMessage', 'videoMessage', 'stickerMessage', 'pollCreationMessage', 'contactMessage', 'locationMessage', 'downloadToFile', 'faststart']) {
  assert.equal(source.includes(banned), false, `hardcoded ${banned} must not return`)
}

const members = [
  { jid: '6281111111111@s.whatsapp.net' },
  { jid: '123456789012345@lid' }
]
const expectedMentions = members.map((member) => member.jid)
const sent = []
const replies = []
let metadataError = null
let participants = members
const client = {
  group: {
    queryGroupMetadata: async (jid) => {
      if (metadataError) throw metadataError
      return { jid, participants }
    }
  },
  message: {
    send: async (jid, content, options) => {
      sent.push({ jid, content, options })
      return { id: 'test' }
    }
  }
}

function makeCtx({ args = [], isGroup = true, chatJid = '120363012345678901@g.us', message }) {
  return {
    args,
    isGroup,
    chatJid,
    event: { message },
    client,
    logger: { warn() {} },
    reply: async (text) => { replies.push(text) }
  }
}

function quotedEvent(quoted) {
  return { extendedTextMessage: { text: '.h', contextInfo: { quotedMessage: quoted } } }
}

function reset() {
  sent.length = 0
  replies.length = 0
  metadataError = null
  participants = members
}

reset()
await h.execute(makeCtx({ isGroup: false, chatJid: '62882221887031@s.whatsapp.net', message: quotedEvent({ conversation: 'hi' }) }))
assert.equal(sent.length, 1)
assert.equal(sent[0].content, 'hi')
assert.deepEqual(sent[0].options, { mentions: ['62882221887031@s.whatsapp.net'] })

reset()
await h.execute(makeCtx({ isGroup: false, chatJid: '120363012345678901@newsletter', message: quotedEvent({ conversation: 'hi' }) }))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['This command only works in a group or private chat.'])

reset()
await h.execute(makeCtx({ message: { conversation: '.h' } }))
assert.deepEqual(replies, ['Reply to a message with .h.'])

reset()
await h.execute(makeCtx({ message: { extendedTextMessage: { text: '.h' } } }))
assert.deepEqual(replies, ['Reply to a message with .h.'])

reset()
await h.execute(makeCtx({ message: quotedEvent({ conversation: 'hello everyone' }) }))
assert.equal(sent.length, 1)
assert.equal(sent[0].content, 'hello everyone')
assert.deepEqual(sent[0].options, { mentions: expectedMentions })

const supported = [
  { extendedTextMessage: { text: 'hi', contextInfo: { stanzaId: 'stale' } } },
  { imageMessage: { mimetype: 'image/png', caption: 'look', mediaKey: new Uint8Array([1, 2]), contextInfo: { stanzaId: 'stale' } } },
  { videoMessage: { mimetype: 'video/mp4', caption: 'clip', gifPlayback: true, seconds: 1 } },
  { ptvMessage: { mimetype: 'video/mp4', seconds: 2 } },
  { audioMessage: { mimetype: 'audio/ogg', ptt: true, seconds: 3 } },
  { documentMessage: { fileName: 'doc.pdf', mimetype: 'application/pdf' } },
  { stickerMessage: { mimetype: 'image/webp' } },
  { pollCreationMessageV3: { name: 'lunch?', options: [{ optionName: 'pizza' }], selectableOptionsCount: 1, contextInfo: { quotedMessage: { conversation: 'stale' } } } },
  { eventMessage: { name: 'meetup', startTime: 1796000000 } },
  { contactMessage: { displayName: 'Budi', vcard: 'BEGIN:VCARD\nFN:Budi\nEND:VCARD' } },
  { contactsArrayMessage: { contacts: [{ displayName: 'Budi', vcard: 'BEGIN:VCARD\nFN:Budi\nEND:VCARD' }] } },
  { locationMessage: { degreesLatitude: -6.2, degreesLongitude: 106.8, name: 'Jakarta' } },
  { liveLocationMessage: { degreesLatitude: -6.2, degreesLongitude: 106.8, accuracyInMeters: 10 } },
  { buttonsMessage: { contentText: 'pick one', buttons: [{ buttonId: 'a', buttonText: { displayText: 'A' } }] } },
  { listMessage: { title: 'Menu', buttonText: 'View', sections: [] } },
  { interactiveMessage: { body: { text: 'hi' } } },
  { productMessage: { title: 'Shoes', priceAmount1000: 99000 } },
  { groupInviteMessage: { groupJid: '120363012345678901@g.us', inviteCode: 'AbCdEfGh', groupName: 'Test' } },
  { richResponseMessage: { submessages: [{ messageText: 'answer' }] } },
  { albumMessage: { expectedImageCount: 2 } },
  { stickerPackMessage: { name: 'pack' } }
]
for (const quoted of supported) {
  reset()
  await h.execute(makeCtx({ message: quotedEvent(quoted) }))
  const key = Object.keys(quoted)[0]
  assert.equal(sent.length, 1, key)
  assert.deepEqual(Object.keys(sent[0].content), [key], key)
  assert.equal(sent[0].content[key].contextInfo, undefined, `${key} stale contextInfo stripped`)
  assert.deepEqual(sent[0].options, { mentions: expectedMentions }, key)
  assert.deepEqual(replies, [], key)
}

const unsupported = [
  { reactionMessage: { key: { id: 'abc' }, text: 'x' } },
  { protocolMessage: { type: 0 } },
  { senderKeyDistributionMessage: { groupId: '120363012345678901@g.us' } }
]
for (const quoted of unsupported) {
  reset()
  await h.execute(makeCtx({ message: quotedEvent(quoted) }))
  assert.equal(sent.length, 0, Object.keys(quoted)[0])
  assert.deepEqual(replies, ['This message does not support mentions.'])
}

reset()
await h.execute(makeCtx({
  message: quotedEvent({ ephemeralMessage: { message: { imageMessage: { mimetype: 'image/png', caption: 'wrapped' } } } })
}))
assert.equal(sent.length, 1)
assert.equal(sent[0].content.imageMessage.caption, 'wrapped')

reset()
metadataError = new Error('iq failed')
await h.execute(makeCtx({ message: quotedEvent({ conversation: 'hi' }) }))
assert.deepEqual(replies, ['Could not load the group members.'])

reset()
participants = []
await h.execute(makeCtx({ message: quotedEvent({ conversation: 'hi' }) }))
assert.deepEqual(replies, ['This group has no members to tag.'])

reset()
await h.execute(makeCtx({ message: { imageMessage: { mimetype: 'image/png', caption: '.h' } } }))
assert.equal(sent.length, 1)
assert.equal(sent[0].content.imageMessage.caption, undefined)
assert.deepEqual(sent[0].options, { mentions: expectedMentions })

reset()
await h.execute(makeCtx({ args: ['hi', 'all'], message: { conversation: '.h hi all' } }))
assert.equal(sent.length, 1)
assert.equal(sent[0].content, 'hi all')
assert.deepEqual(sent[0].options, { mentions: expectedMentions })
