import assert from 'node:assert/strict'
import ach from '../plugins/ach.js'

const replies = []
let channels = []
let listError = null
const ctx = {
  client: {
    newsletter: {
      listSubscribed: async () => {
        if (listError) throw listError
        return channels
      }
    }
  },
  logger: { warn() {} },
  reply: async (text) => { replies.push(text) }
}

channels = [
  { jid: '111@newsletter', name: 'Alpha' },
  { jid: '222@newsletter', name: 'Beta' }
]
await ach.execute(ctx)
assert.deepEqual(replies, ['Alpha (111@newsletter)\nBeta (222@newsletter)'])

replies.length = 0
channels = []
await ach.execute(ctx)
assert.deepEqual(replies, ['The bot has not joined any channel.'])

replies.length = 0
channels = [{ jid: '333@newsletter' }]
await ach.execute(ctx)
assert.deepEqual(replies, ['333@newsletter (333@newsletter)'])

replies.length = 0
listError = new Error('network down')
await ach.execute(ctx)
assert.deepEqual(replies, ['Could not load the channel list.'])

console.log('ach test passed')
