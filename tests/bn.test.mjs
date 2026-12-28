import assert from 'node:assert/strict'
import bn from '../plugins/bn.js'

const blocked = []
const replies = []
let blockError = null

function makeCtx({ args = [], isOwner = true } = {}) {
  return {
    args,
    isOwner,
    client: {
      privacy: {
        blockUser: async (jid) => {
          if (blockError) throw blockError
          blocked.push(jid)
        }
      }
    },
    logger: { warn() {} },
    reply: async (text) => { replies.push(text) }
  }
}

await bn.execute(makeCtx({ args: ['62895700747718'] }))
assert.deepEqual(blocked, ['62895700747718@s.whatsapp.net'])
assert.deepEqual(replies, ['62895700747718 blocked.'])

blocked.length = 0
replies.length = 0
await bn.execute(makeCtx({ args: ['62895700747718@s.whatsapp.net'] }))
assert.deepEqual(blocked, ['62895700747718@s.whatsapp.net'])
assert.deepEqual(replies, ['62895700747718 blocked.'])

blocked.length = 0
replies.length = 0
await bn.execute(makeCtx({ args: ['62895700747718'], isOwner: false }))
assert.deepEqual(blocked, [])
assert.deepEqual(replies, ['Only the owner can use this command.'])

blocked.length = 0
replies.length = 0
await bn.execute(makeCtx({ args: [] }))
assert.deepEqual(blocked, [])
assert.deepEqual(replies, ['Usage: .bn <phone number>'])

blocked.length = 0
replies.length = 0
await bn.execute(makeCtx({ args: ['62895700747718', 'extra'] }))
assert.deepEqual(blocked, [])
assert.deepEqual(replies, ['Usage: .bn <phone number>'])

blocked.length = 0
replies.length = 0
await bn.execute(makeCtx({ args: ['not-a-number'] }))
assert.deepEqual(blocked, [])
assert.deepEqual(replies, ['That is not a phone number.'])

blocked.length = 0
replies.length = 0
await bn.execute(makeCtx({ args: ['123'] }))
assert.deepEqual(blocked, [])
assert.deepEqual(replies, ['That is not a phone number.'])

blocked.length = 0
replies.length = 0
blockError = new Error('server rejected')
await bn.execute(makeCtx({ args: ['62895700747718'] }))
assert.deepEqual(blocked, [])
assert.deepEqual(replies, ['Could not block that number.'])
blockError = null
