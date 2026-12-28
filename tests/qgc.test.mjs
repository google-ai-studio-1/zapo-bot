import qgcPlugin from '../plugins/qgc.js'

function fail(message) {
  console.error('FAIL: ' + message)
  process.exitCode = 1
}

function check(condition, message) {
  if (!condition) fail(message)
}

const groupJid = '120363123456789012@g.us'

function makeCtx({ isGroup = true, leave } = {}) {
  const calls = []
  const replies = []
  const client = {
    group: {
      leaveGroup: async (jids) => {
        calls.push(jids)
        return leave ? leave(jids) : undefined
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
await qgcPlugin.execute(group.ctx)
check(group.replies[0] === 'Leaving this group.', 'group: expected the leaving reply first, got ' + group.replies[0])
check(group.calls.length === 1, 'group: expected one leave call')
check(Array.isArray(group.calls[0]) && group.calls[0][0] === groupJid, 'group: expected the leave call with the group jid')
check(group.replies.length === 1, 'group: expected no failure reply on success')

const dm = makeCtx({ isGroup: false })
await qgcPlugin.execute(dm.ctx)
check(dm.calls.length === 0, 'dm: expected no leave call outside a group')
check(dm.replies.at(-1) === 'This command only works inside a group.', 'dm: expected the group-only reply, got ' + dm.replies.at(-1))

const failed = makeCtx({ leave: async () => { throw new Error('group.leave iq failed (500: internal-error)') } })
await qgcPlugin.execute(failed.ctx)
check(failed.replies[0] === 'Leaving this group.', 'failed: expected the leaving reply before the attempt')
check(failed.replies.at(-1).startsWith('Could not leave the group ('), 'failed: expected the failure reply, got ' + failed.replies.at(-1))
check(failed.replies.at(-1).includes('500'), 'failed: expected the server error in the reply')

if (!process.exitCode) console.log('qgc tests passed')
