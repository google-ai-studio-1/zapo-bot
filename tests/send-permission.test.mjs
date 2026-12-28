import assert from 'node:assert/strict'
import { groupSendBlock, channelSendBlock, isSendForbiddenError, GROUP_ADMIN_ONLY_MESSAGE } from '../src/sendPermission.js'
import { resolveTargetGroup } from '../src/groupTarget.js'
import { createRouter } from '../src/router.js'

const nack = new Error('negative publish ack: tag=ack id=ABC class=message error=420')
nack.name = 'MessagePublishNackError'
assert.equal(isSendForbiddenError(nack), true)
assert.equal(isSendForbiddenError(new Error('negative publish ack: tag=ack id=ABC class=message error=479')), false)
assert.equal(isSendForbiddenError(new Error('network down')), false)
assert.equal(isSendForbiddenError(null), false)

function groupClient(metadata) {
  return {
    getCredentials: () => ({ meJid: '111:4@s.whatsapp.net', meLid: '222@lid' }),
    group: { queryGroupMetadata: async () => metadata }
  }
}

assert.equal(await groupSendBlock(groupClient({ announce: false, participants: [] }), '999@g.us', []), null)
assert.equal(await groupSendBlock(groupClient({
  announce: true,
  participants: [{ jid: '111@s.whatsapp.net', isAdmin: true }]
}), '999@g.us', []), null, 'admin bot can send in announce group')
assert.equal(await groupSendBlock(groupClient({
  announce: true,
  participants: [{ jid: '333@s.whatsapp.net', lid: '222@lid', isSuperAdmin: true }]
}), '999@g.us', []), null, 'lid match with superadmin can send')
assert.equal(await groupSendBlock(groupClient({
  announce: true,
  participants: [{ jid: '111@s.whatsapp.net', isAdmin: false }]
}), '999@g.us', []), GROUP_ADMIN_ONLY_MESSAGE)
assert.equal(await groupSendBlock(groupClient({
  announce: true,
  participants: [{ jid: '333@s.whatsapp.net', isAdmin: true }]
}), '999@g.us', []), GROUP_ADMIN_ONLY_MESSAGE, 'bot not in participant list is blocked')
assert.match(await groupSendBlock(groupClient({ suspended: true, participants: [] }), '999@g.us', []), /suspended/)
assert.equal(await groupSendBlock({ group: { queryGroupMetadata: async () => { throw new Error('down') } } }, '999@g.us', [], { warn() {} }), null, 'metadata failure fails open')
assert.equal(await groupSendBlock({}, '999@g.us', []), null, 'missing metadata API fails open')
assert.equal(await groupSendBlock(groupClient({ announce: true, participants: [] }), '111@s.whatsapp.net', []), null, 'private chat not checked')

assert.equal(await channelSendBlock({ newsletter: { fetch: async () => ({ viewerRole: 'ADMIN' }) } }, '123@newsletter'), null)
assert.match(await channelSendBlock({ newsletter: { fetch: async () => ({ viewerRole: 'SUBSCRIBER' }) } }, '123@newsletter'), /not an admin/)

const replies = []
const targetCtx = {
  chatJid: '111@g.us',
  isGroup: true,
  ownerJids: ['111@s.whatsapp.net'],
  client: {
    getCredentials: () => ({ meJid: '111@s.whatsapp.net' }),
    group: {
      queryAllGroups: async () => [{ jid: '999@g.us', subject: 'Closed Group' }],
      queryGroupMetadata: async () => ({ announce: true, participants: [{ jid: '111@s.whatsapp.net', isAdmin: false }] })
    }
  },
  logger: { warn() {} },
  reply: async (text) => { replies.push(text) }
}
assert.equal(await resolveTargetGroup(targetCtx, '999@g.us', true), null, 'closed target group refused before sending')
assert.deepEqual(replies, [GROUP_ADMIN_ONLY_MESSAGE])

const startedAt = Date.now()
const freshSeconds = Math.floor(Date.now() / 1000)
let executed = 0
const sent = []
const routerClient = {
  getCredentials: () => ({ meJid: '111@s.whatsapp.net' }),
  group: {
    queryGroupMetadata: async () => ({ announce: true, participants: [{ jid: '111@s.whatsapp.net', isAdmin: false }] })
  },
  message: { send: async (jid, text) => { sent.push({ jid, text }); throw nack } }
}
const router = createRouter({
  getClient: () => routerClient,
  db: {},
  plugins: new Map([['swgc', { execute: async () => { executed += 1 } }]]),
  pluginsDir: '.',
  access: { isOwner: () => true, canRun: async () => true },
  getOwnerJid: () => '111@s.whatsapp.net',
  getOwnerJids: () => new Set(['111@s.whatsapp.net']),
  logger: { info() {}, warn() {}, error() { throw new Error('must not log error stack for 420 block') } },
  startedAt
})
await router({
  key: { remoteJid: '999@g.us', id: 'm1', fromMe: false, participant: '333@s.whatsapp.net' },
  message: { conversation: '.swgc hello' },
  timestampSeconds: freshSeconds
})
assert.equal(executed, 0, 'plugin not executed in closed group')
assert.equal(sent.length, 1, 'clean English reply attempted once')
assert.equal(sent[0].text, GROUP_ADMIN_ONLY_MESSAGE)

const failingRouter = createRouter({
  getClient: () => ({
    getCredentials: () => ({ meJid: '111@s.whatsapp.net' }),
    group: { queryGroupMetadata: async () => ({ announce: false, participants: [] }) },
    message: { send: async () => { throw nack } }
  }),
  db: {},
  plugins: new Map([['swgc', { execute: async () => { throw nack } }]]),
  pluginsDir: '.',
  access: { isOwner: () => true, canRun: async () => true },
  getOwnerJid: () => '111@s.whatsapp.net',
  logger: { info() {}, warn() {}, error() { throw new Error('must not log error stack for 420') } },
  startedAt
})
await failingRouter({
  key: { remoteJid: '999@g.us', id: 'm2', fromMe: false, participant: '333@s.whatsapp.net' },
  message: { conversation: '.swgc 888@g.us hello' },
  timestampSeconds: freshSeconds
})

console.log('send permission tests passed')
