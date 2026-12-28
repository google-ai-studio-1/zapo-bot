import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import swgc from '../plugins/swgc.js'

const jpegBytes = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00
])

const sent = []
const replies = []
let groups = [{ jid: '999@g.us', subject: 'Target Group' }]

function makeCtx({ args = [], isGroup = true, chatJid = '111@g.us', message = {} } = {}) {
  return {
    client: {
      group: {
        queryAllGroups: async () => groups
      },
      message: {
        send: async (jid, content) => {
          sent.push({ jid, content })
          return { id: 'test' }
        },
        downloadToFile: async (source, filePath) => {
          await writeFile(filePath, jpegBytes)
        },
        upload: async (source, options) => ({
          url: 'https://mmg.whatsapp.net/test',
          directPath: '/test/path',
          mediaKey: new Uint8Array(32).fill(1),
          fileSha256: new Uint8Array(32).fill(2),
          fileEncSha256: new Uint8Array(32).fill(3),
          fileLength: 1234,
          mediaKeyTimestamp: 1700000000,
          mimetype: options.mimetype
        })
      }
    },
    event: { message },
    args,
    chatJid,
    isGroup,
    logger: { warn: () => {} },
    reply: async (text) => { replies.push(text) }
  }
}

function reset() {
  sent.length = 0
  replies.length = 0
}

let ctx = makeCtx({ args: ['999@g.us', 'hello', 'there'], isGroup: false, chatJid: '123@s.whatsapp.net' })
await swgc.execute(ctx)
assert.equal(sent.length, 1)
assert.equal(sent[0].jid, '999@g.us')
assert.equal(sent[0].content.groupStatusMessageV2.message.extendedTextMessage.text, 'hello there')
assert.deepEqual(replies, ['Group status posted to Target Group.'])

reset()
ctx = makeCtx({ args: ['hello'] })
await swgc.execute(ctx)
assert.equal(sent.length, 1)
assert.equal(sent[0].jid, '111@g.us')
assert.equal(sent[0].content.groupStatusMessageV2.message.extendedTextMessage.text, 'hello')
assert.deepEqual(replies, ['Group status posted.'])

reset()
ctx = makeCtx({ args: ['555@g.us', 'hello'], isGroup: false, chatJid: '123@s.whatsapp.net' })
await swgc.execute(ctx)
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['The bot is not a member of that group. Use .agc to see the groups it joined.'])

reset()
ctx = makeCtx({
  args: ['999@g.us'],
  isGroup: false,
  chatJid: '123@s.whatsapp.net',
  message: { imageMessage: { width: 100, height: 100, mimetype: 'image/jpeg' } }
})
await swgc.execute(ctx)
assert.equal(sent.length, 1)
assert.equal(sent[0].jid, '999@g.us')
assert.ok(sent[0].content.groupStatusMessageV2.message.imageMessage)
assert.deepEqual(replies, ['Group status posted to Target Group.'])

reset()
ctx = makeCtx({ args: [], isGroup: false, chatJid: '123@s.whatsapp.net' })
await swgc.execute(ctx)
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['This command only works inside a group.'])
