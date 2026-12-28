import assert from 'node:assert/strict'
import allow from '../plugins/allow.js'

const GROUP = '120363999@g.us'
const PERSON = '62882221887031@s.whatsapp.net'

function makeCtx({ message, chatJid = GROUP, isGroup = true }) {
  const allows = new Set()
  const replies = []
  const ctx = {
    isOwner: true,
    isGroup,
    chatJid,
    event: { message },
    db: {
      addAllow: async (kind, jid) => { allows.add(kind + ':' + jid) },
      removeAllow: async (kind, jid) => { allows.delete(kind + ':' + jid) },
      isAllowed: async (kind, jid) => allows.has(kind + ':' + jid)
    },
    reply: async (text) => { replies.push(text) }
  }
  return { ctx, allows, replies }
}

const replyToPerson = {
  extendedTextMessage: {
    text: '.allow',
    contextInfo: {
      stanzaId: 'ABC',
      participant: PERSON,
      quotedMessage: { conversation: 'jadiin gw owner' }
    }
  }
}
const first = makeCtx({ message: replyToPerson })
await allow.execute(first.ctx)
assert.deepEqual([...first.allows], ['user:' + PERSON], 'reply in group must allow the person, not the group')
assert.equal(first.replies.at(-1), 'Allowed 1 person(s) in this group.')
await allow.execute(first.ctx)
assert.deepEqual([...first.allows], [], 'second .allow on the same person must turn it off')
assert.equal(first.replies.at(-1), 'Disallowed 1 person(s) in this group.')

const group = makeCtx({ message: { conversation: '.allow' } })
await allow.execute(group.ctx)
assert.deepEqual([...group.allows], ['group:' + GROUP])
await allow.execute(group.ctx)
assert.deepEqual([...group.allows], [], 'second .allow on the same group must turn it off')
assert.equal(group.replies.at(-1), 'This group is no longer allowed.')

console.log('allow tests passed')
