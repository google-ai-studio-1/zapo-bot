import { createAccessChecker } from '../src/access.js'
import { resolveSenderJids } from '../src/message.js'

const OWNER_PN = '6281111111111@s.whatsapp.net'
const OWNER_LID = '100000000000001@lid'
const USER_PN = '6282222222222@s.whatsapp.net'
const USER_LID = '100000000000002@lid'
const GROUP = '120363000000000000@g.us'

function makeDb({ selfMode = 'off', allows = [] } = {}) {
  const set = new Set(allows.map(([kind, jid]) => `${kind}:${jid}`))
  return {
    getSelfMode: async () => selfMode,
    isAllowed: async (kind, jid) => set.has(`${kind}:${jid}`)
  }
}

const ownerJids = new Set([OWNER_PN, OWNER_LID])
const access = createAccessChecker(makeDb(), () => ownerJids)
const results = []
function check(label, actual, expected) {
  const ok = actual === expected
  results.push(ok)
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: got ${actual}, want ${expected}`)
}

const groupEventOwnerLid = {
  key: { remoteJid: GROUP, participant: OWNER_LID, participantAlt: OWNER_PN, id: '1', fromMe: false, isGroup: true }
}
const groupEventOwnerLidNoAlt = {
  key: { remoteJid: GROUP, participant: OWNER_LID, id: '2', fromMe: false, isGroup: true }
}
const groupEventUserLid = {
  key: { remoteJid: GROUP, participant: USER_LID, participantAlt: USER_PN, id: '3', fromMe: false, isGroup: true }
}
const groupEventUserLidNoAlt = {
  key: { remoteJid: GROUP, participant: USER_LID, id: '4', fromMe: false, isGroup: true }
}
const groupEventStranger = {
  key: { remoteJid: GROUP, participant: '6283333333333@s.whatsapp.net', id: '5', fromMe: false, isGroup: true }
}
const dmEventOwner = {
  key: { remoteJid: OWNER_PN, id: '6', fromMe: false, isGroup: false }
}
const dmEventUserLidAlt = {
  key: { remoteJid: USER_LID, remoteJidAlt: USER_PN, id: '7', fromMe: false, isGroup: false }
}

console.log('senderJids owner LID group:', JSON.stringify(resolveSenderJids(groupEventOwnerLid, OWNER_PN)))
console.log('senderJids user LID group:', JSON.stringify(resolveSenderJids(groupEventUserLid, OWNER_PN)))

const selfOn = createAccessChecker(makeDb({ selfMode: 'on' }), () => ownerJids)
check('owner in LID group, self on', await selfOn.canRun(resolveSenderJids(groupEventOwnerLid, OWNER_PN), GROUP, true), true)
check('owner in LID group no alt, self on', await selfOn.canRun(resolveSenderJids(groupEventOwnerLidNoAlt, OWNER_PN), GROUP, true), true)
check('owner in DM, self on', await selfOn.canRun(resolveSenderJids(dmEventOwner, OWNER_PN), OWNER_PN, false), true)
check('stranger in group, self on', await selfOn.canRun(resolveSenderJids(groupEventStranger, OWNER_PN), GROUP, true), false)

const allowedUser = createAccessChecker(makeDb({ allows: [['user', USER_PN]] }), () => ownerJids)
check('allowed user in LID group, self off', await allowedUser.canRun(resolveSenderJids(groupEventUserLid, OWNER_PN), GROUP, true), true)
check('allowed user in LID group no alt, self off', await allowedUser.canRun(resolveSenderJids(groupEventUserLidNoAlt, OWNER_PN), GROUP, true), false)
check('allowed user in DM via remoteJidAlt, self off', await allowedUser.canRun(resolveSenderJids(dmEventUserLidAlt, OWNER_PN), USER_LID, false), true)
check('stranger in group, self off', await allowedUser.canRun(resolveSenderJids(groupEventStranger, OWNER_PN), GROUP, true), false)

const allowedGroup = createAccessChecker(makeDb({ allows: [['group', GROUP]] }), () => ownerJids)
const allowedGroupSelfOn = createAccessChecker(makeDb({ selfMode: 'on', allows: [['group', GROUP]] }), () => ownerJids)
check('any member in allowed group, self off', await allowedGroup.canRun(resolveSenderJids(groupEventStranger, OWNER_PN), GROUP, true), true)
check('any member in allowed group, self on', await allowedGroupSelfOn.canRun(resolveSenderJids(groupEventStranger, OWNER_PN), GROUP, true), false)

const emptyDb = createAccessChecker(makeDb(), () => ownerJids)
check('nobody allowed anywhere, self off', await emptyDb.canRun(resolveSenderJids(groupEventStranger, OWNER_PN), GROUP, true), false)

const CHANNEL = '120363415234971896@newsletter'
const channelEventAdmin = {
  key: { remoteJid: CHANNEL, id: '8', fromMe: false, isGroup: false, isNewsletter: true }
}
const channelEventOwner = {
  key: { remoteJid: CHANNEL, id: '9', fromMe: true, isGroup: false, isNewsletter: true }
}
const allowedChannel = createAccessChecker(makeDb({ allows: [['channel', CHANNEL]] }), () => ownerJids)
const allowedChannelSelfOn = createAccessChecker(makeDb({ selfMode: 'on', allows: [['channel', CHANNEL]] }), () => ownerJids)
check('admin post in allowed channel, self off', await allowedChannel.canRun(resolveSenderJids(channelEventAdmin, OWNER_PN), CHANNEL, false), true)
check('admin post in allowed channel, self on', await allowedChannelSelfOn.canRun(resolveSenderJids(channelEventAdmin, OWNER_PN), CHANNEL, false), false)
check('admin post in unallowed channel, self off', await emptyDb.canRun(resolveSenderJids(channelEventAdmin, OWNER_PN), CHANNEL, false), false)
check('owner post in unallowed channel, self off', await emptyDb.canRun(resolveSenderJids(channelEventOwner, OWNER_PN), CHANNEL, false), true)
check('allowed user post in unallowed channel, self off', await allowedUser.canRun(resolveSenderJids(channelEventAdmin, OWNER_PN), CHANNEL, false), false)

if (results.some((ok) => !ok)) process.exitCode = 1
console.log('access test done')
