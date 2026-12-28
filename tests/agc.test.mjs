import assert from 'node:assert/strict'
import agc from '../plugins/agc.js'

const replies = []
let groups = []
let listError = null
const ctx = {
  client: {
    group: {
      queryAllGroups: async () => {
        if (listError) throw listError
        return groups
      }
    }
  },
  logger: { warn() {} },
  reply: async (text) => { replies.push(text) }
}

groups = [
  { jid: '111@g.us', subject: 'Alpha' },
  { jid: '222@g.us', subject: 'Beta' }
]
await agc.execute(ctx)
assert.deepEqual(replies, ['Alpha (111@g.us)\nBeta (222@g.us)'])

replies.length = 0
groups = []
await agc.execute(ctx)
assert.deepEqual(replies, ['The bot has not joined any group.'])

replies.length = 0
groups = [{ jid: '333@g.us', subject: '' }]
await agc.execute(ctx)
assert.deepEqual(replies, ['333@g.us (333@g.us)'])

replies.length = 0
listError = new Error('network down')
await agc.execute(ctx)
assert.deepEqual(replies, ['Could not load the group list.'])
