import assert from 'node:assert/strict'
import sn from '../plugins/sn.js'

const saved = []
const replies = []
const client = {
  chat: {
    set: async (input) => { saved.push(input) }
  },
  group: {
    queryGroupMetadata: async () => ({
      participants: [{
        jid: '72628534530145@lid',
        lid: '72628534530145@lid',
        phoneNumber: '6284444444444',
        displayName: 'cacaa'
      }, {
        jid: '6282121979710@s.whatsapp.net',
        phoneNumber: '6282121979710',
        displayName: 'Aldo'
      }]
    })
  }
}

function makeCtx({ args = [], isGroup = false, chatJid = '6281111111111@s.whatsapp.net', message }) {
  return {
    args,
    isGroup,
    chatJid,
    event: { message },
    client,
    contacts: { getByJid: async (jid) => jid === '6282121979710@s.whatsapp.net' ? { pushName: 'cacaa mw nasi padahg' } : { pushName: 'Rina' } },
    logger: { warn() {} },
    reply: async (text) => { replies.push(text) }
  }
}

function reset() {
  saved.length = 0
  replies.length = 0
}

reset()
await sn.execute(makeCtx({ message: { conversation: '.sn' } }))
assert.deepEqual(saved, [{
  schema: 'Contact',
  id: '6281111111111@s.whatsapp.net',
  fullName: 'Rina',
  firstName: 'Rina'
}])
assert.deepEqual(replies, ['Saved Rina (6281111111111) to the address book.'])

reset()
await sn.execute(makeCtx({ args: ['Budi', 'Santoso'], message: { conversation: '.sn Budi Santoso' } }))
assert.equal(saved[0].fullName, 'Budi Santoso')
assert.equal(saved[0].firstName, 'Budi')

reset()
await sn.execute(makeCtx({
  isGroup: true,
  chatJid: '120363012345678901@g.us',
  args: ['@6282222222222', 'Ani'],
  message: { extendedTextMessage: { text: '.sn @6282222222222 Ani', contextInfo: { mentionedJid: ['6282222222222@s.whatsapp.net'] } } }
}))
assert.equal(saved[0].id, '6282222222222@s.whatsapp.net')
assert.equal(saved[0].fullName, 'Ani')

reset()
await sn.execute(makeCtx({
  isGroup: true,
  chatJid: '120363012345678901@g.us',
  message: { extendedTextMessage: { text: '.sn', contextInfo: { quotedMessage: { conversation: 'hi' }, participant: '6283333333333@s.whatsapp.net' } } }
}))
assert.equal(saved[0].id, '6283333333333@s.whatsapp.net')

reset()
await sn.execute(makeCtx({
  isGroup: true,
  chatJid: '120363012345678901@g.us',
  message: { conversation: '.sn' }
}))
assert.equal(saved.length, 0)
assert.deepEqual(replies, ['Reply to a person or tag them with .sn.'])

reset()
await sn.execute(makeCtx({
  chatJid: '120363012345678901@newsletter',
  message: { conversation: '.sn' }
}))
assert.equal(saved.length, 0)
assert.deepEqual(replies, ['This command only works in a group or private chat.'])

reset()
await sn.execute(makeCtx({
  isGroup: true,
  chatJid: '120363012345678901@g.us',
  args: ['@72628534530145', 'mw', 'nasi', 'padahg'],
  message: { extendedTextMessage: { text: '.sn @72628534530145 mw nasi padahg', contextInfo: { mentionedJid: ['72628534530145@lid'] } } }
}))
assert.equal(saved[0].id, '6284444444444@s.whatsapp.net')
assert.equal(saved[0].fullName, 'mw nasi padahg')
assert.deepEqual(replies, ['Saved mw nasi padahg (6284444444444) to the address book.'])

reset()
await sn.execute(makeCtx({
  isGroup: true,
  chatJid: '120363012345678901@g.us',
  args: ['@72628534530145'],
  message: { extendedTextMessage: { text: '.sn @72628534530145', contextInfo: { mentionedJid: ['72628534530145@lid'] } } }
}))
assert.equal(saved[0].id, '6284444444444@s.whatsapp.net')
assert.equal(saved[0].fullName, 'Rina')

reset()
await sn.execute(makeCtx({
  isGroup: true,
  chatJid: '120363012345678901@g.us',
  args: ['@6282121979710'],
  message: { extendedTextMessage: { text: '.sn @6282121979710', contextInfo: { mentionedJid: ['6282121979710@s.whatsapp.net'] } } }
}))
assert.equal(saved[0].id, '6282121979710@s.whatsapp.net')
assert.equal(saved[0].fullName, 'cacaa mw nasi padahg')

console.log('sn tests passed')
