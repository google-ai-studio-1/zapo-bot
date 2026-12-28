import assert from 'node:assert/strict'
import { createRouter } from '../src/router.js'

const startedAt = Date.now()
const executed = []
const selected = []
const sent = []
const fakeClient = { message: { send: async (jid, text) => { sent.push({ jid, text }) } } }
const plugins = new Map([
  ['jc', { execute: async (ctx) => { executed.push(ctx.args.join(' ')) } }],
  ['menu', { handleSelect: async (ctx, selection) => { selected.push(selection) } }]
])
const logs = []
const router = createRouter({
  getClient: () => fakeClient,
  db: {},
  plugins,
  pluginsDir: '.',
  access: { isOwner: () => true, canRun: async () => true },
  getOwnerJid: () => '111@s.whatsapp.net',
  logger: { info: (msg) => { logs.push(msg) }, warn() {}, error() {} },
  startedAt
})

function commandEvent(text, timestampSeconds, id = 'msg-' + Math.random()) {
  return {
    key: { remoteJid: '123@s.whatsapp.net', id, fromMe: false, isGroup: false },
    message: { conversation: text },
    ...(timestampSeconds === undefined ? {} : { timestampSeconds })
  }
}

const oldSeconds = Math.floor(startedAt / 1000) - 3600
await router(commandEvent('.jc https://whatsapp.com/channel/OLDCODE', oldSeconds, 'msg-old'))
assert.equal(executed.length, 0, 'stale command from before startup was executed')

const freshSeconds = Math.floor(Date.now() / 1000)
await router(commandEvent('.jc https://whatsapp.com/channel/NEWCODE', freshSeconds, 'msg-new'))
assert.deepEqual(executed, ['https://whatsapp.com/channel/NEWCODE'], 'fresh command was not executed')

await router(commandEvent('.jc https://whatsapp.com/channel/NOTIME', undefined, 'msg-notime'))
assert.deepEqual(executed, ['https://whatsapp.com/channel/NEWCODE'], 'command without a timestamp ran')

await router(commandEvent('.jc https://whatsapp.com/channel/REDELIVERED', freshSeconds, 'msg-old'))
assert.deepEqual(executed, ['https://whatsapp.com/channel/NEWCODE'], 'redelivery of an ignored stale command ran')
assert.ok(logs.some((msg) => msg.startsWith('Ignoring redelivery of stale command:')), 'redelivery was not logged as a redelivery')

await router(commandEvent('.jc https://whatsapp.com/channel/REDELIVERED-NOTIME', undefined, 'msg-old'))
assert.deepEqual(executed, ['https://whatsapp.com/channel/NEWCODE'], 'redelivery without a timestamp ran')

await router(commandEvent('.jc https://whatsapp.com/channel/NOTIME-AGAIN', undefined, 'msg-notime'))
assert.deepEqual(executed, ['https://whatsapp.com/channel/NEWCODE'], 'redelivery of a timestamp-less ignored command ran')

await router({
  key: { remoteJid: '123@s.whatsapp.net', id: 'msg-sel', fromMe: false, isGroup: false },
  message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'row-1' } } },
  timestampSeconds: oldSeconds
})
assert.equal(selected.length, 0, 'stale list selection was handled')

await router({
  key: { remoteJid: '123@s.whatsapp.net', id: 'msg-sel2', fromMe: false, isGroup: false },
  message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'row-2' } } },
  timestampSeconds: freshSeconds
})
assert.deepEqual(selected, ['row-2'], 'fresh list selection was not handled')

await router({
  key: { remoteJid: '123@s.whatsapp.net', id: 'msg-sel', fromMe: false, isGroup: false },
  message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'row-1' } } },
  timestampSeconds: freshSeconds
})
assert.deepEqual(selected, ['row-2'], 'redelivery of an ignored stale selection was handled')

const logCountBeforeUnknown = logs.length
await router(commandEvent('.teks ngasal', oldSeconds, 'msg-unknown'))
assert.equal(logs.length, logCountBeforeUnknown, 'unknown command was logged as an ignored stale command')

const deniedRouter = createRouter({
  getClient: () => fakeClient,
  db: {},
  plugins,
  pluginsDir: '.',
  access: { isOwner: () => false, canRun: async () => false },
  getOwnerJid: () => '111@s.whatsapp.net',
  logger: { info: (msg) => { logs.push(msg) }, warn() {}, error() {} },
  startedAt
})
await deniedRouter(commandEvent('.jc https://whatsapp.com/channel/DENIED', oldSeconds, 'msg-denied'))
assert.equal(logs.length, logCountBeforeUnknown, 'non-allowed source was logged as an ignored stale command')
assert.deepEqual(executed, ['https://whatsapp.com/channel/NEWCODE'], 'non-allowed stale command ran')

console.log('router stale tests passed')
