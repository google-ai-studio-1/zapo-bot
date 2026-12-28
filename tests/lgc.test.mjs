import asPlugin from '../plugins/lgc.js'

function fail(message) {
  console.error('FAIL: ' + message)
  process.exitCode = 1
}

function check(condition, message) {
  if (!condition) fail(message)
}

const groupJid = '120363123456789012@g.us'
const code = 'AbCdEf1234567890'

function makeCtx({ isGroup = true, query = async () => code } = {}) {
  const calls = []
  const replies = []
  const client = {
    group: {
      queryInviteCode: async (jid) => {
        calls.push(jid)
        return query(jid)
      }
    }
  }
  const ctx = {
    client,
    event: { key: { remoteJid: groupJid, id: '1', fromMe: false, isGroup }, message: {} },
    args: [],
    chatJid: groupJid,
    senderJid: '6281234567890@s.whatsapp.net',
    isGroup,
    logger: { warn: () => {} },
    reply: async (text) => { replies.push(text) }
  }
  return { ctx, calls, replies }
}

const group = makeCtx()
await asPlugin.execute(group.ctx)
check(group.calls.length === 1 && group.calls[0] === groupJid, 'group: expected one query for the group jid')
check(group.replies.length === 1, 'group: expected one reply')
check(group.replies[0] === 'https://chat.whatsapp.com/' + code, 'group: expected just the invite link, got ' + group.replies[0])

const dm = makeCtx({ isGroup: false })
await asPlugin.execute(dm.ctx)
check(dm.calls.length === 0, 'dm: expected no query outside a group')
check(dm.replies.at(-1) === 'This command only works inside a group.', 'dm: expected the group-only reply, got ' + dm.replies.at(-1))

const denied = makeCtx({ query: async () => { throw new Error('403 not-authorized') } })
await asPlugin.execute(denied.ctx)
check(denied.replies.at(-1) === 'I need to be a group admin to get the invite link. Make the bot an admin first.', 'denied: expected the admin reply, got ' + denied.replies.at(-1))

const failed = makeCtx({ query: async () => { throw new Error('timeout') } })
await asPlugin.execute(failed.ctx)
check(failed.replies.at(-1) === 'Could not get the invite link for this group.', 'failed: expected the failure reply, got ' + failed.replies.at(-1))

const empty = makeCtx({ query: async () => '' })
await asPlugin.execute(empty.ctx)
check(empty.replies.at(-1) === 'Could not get the invite link for this group.', 'empty: expected the failure reply for an empty code')

if (!process.exitCode) console.log('lgc tests passed')
