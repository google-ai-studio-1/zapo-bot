import ama from '../plugins/ama.js'

function check(condition, message) {
  if (!condition) {
    console.error('FAIL: ' + message)
    process.exitCode = 1
  }
}

const groupJid = '120363123456789012@g.us'
const botJid = '867051314767696@bot'

function makeCtx({ isGroup = true, metadata, addResult = [{ status: 'ok', jid: botJid }], pending = [] } = {}) {
  const calls = []
  const replies = []
  const client = {
    getCredentials: () => ({ meJid: '6281234567890@s.whatsapp.net', meLid: '123456789012345@lid' }),
    group: {
      queryGroupMetadata: async () => metadata,
      addParticipants: async (jid, participants) => {
        calls.push([jid, participants])
        return addResult
      },
      queryMembershipApprovalRequests: async () => pending
    },
    bot: {
      listBots: async () => [{ jid: '13135550002@bot', fbidJid: botJid, isDefault: true }]
    }
  }
  const ctx = {
    client,
    args: [],
    chatJid: groupJid,
    isGroup,
    logger: { warn: () => {} },
    reply: async (text) => { replies.push(text) }
  }
  return { ctx, calls, replies }
}

const adminMeta = {
  memberAddMode: 'admin_add',
  participants: [{ jid: '123456789012345@lid', isAdmin: true }]
}

const added = makeCtx({ metadata: adminMeta })
await ama.execute(added.ctx)
check(added.calls.length === 1 && added.calls[0][0] === groupJid && added.calls[0][1][0] === botJid, 'admin: expected addParticipants with the Meta AI fbid jid')
check(added.replies.at(-1) === 'Meta AI has been added to this group.', 'admin: expected success reply, got ' + added.replies.at(-1))

const allMember = makeCtx({ metadata: { memberAddMode: 'all_member_add', participants: [{ jid: '6281234567890@s.whatsapp.net' }] } })
await ama.execute(allMember.ctx)
check(allMember.calls.length === 1, 'all_member_add: expected add without admin')

const noPermission = makeCtx({ metadata: { memberAddMode: 'admin_add', participants: [{ jid: '6281234567890@s.whatsapp.net' }] } })
await ama.execute(noPermission.ctx)
check(noPermission.calls.length === 0, 'no permission: expected no add attempt')
check(noPermission.replies.at(-1).startsWith('I do not have permission to add members'), 'no permission: expected permission reply, got ' + noPermission.replies.at(-1))

const dm = makeCtx({ isGroup: false, metadata: adminMeta })
await ama.execute(dm.ctx)
check(dm.calls.length === 0, 'dm: expected no add outside a group')
check(dm.replies.at(-1) === 'This command only works inside a group.', 'dm: expected group-only reply')

const already = makeCtx({ metadata: { memberAddMode: 'all_member_add', participants: [{ jid: botJid }] } })
await ama.execute(already.ctx)
check(already.calls.length === 0, 'already member: expected no add attempt')
check(already.replies.at(-1) === 'Meta AI is already a member of this group.', 'already member: expected already reply')

const refused = makeCtx({ metadata: adminMeta, addResult: [{ status: 'error', code: 403, jid: botJid }] })
await ama.execute(refused.ctx)
check(refused.replies.at(-1) === 'Could not add Meta AI to this group (error 403).', 'refused: expected error reply, got ' + refused.replies.at(-1))

if (!process.exitCode) console.log('ama tests passed')

const approvalMeta = {
  memberAddMode: 'all_member_add',
  membershipApprovalEnabled: true,
  participants: [{ jid: '6281234567890@s.whatsapp.net' }]
}
const approvalPending = makeCtx({ metadata: approvalMeta })
await ama.execute(approvalPending.ctx)
check(approvalPending.calls.length === 1, 'approval: expected add attempt by non-admin')
check(approvalPending.replies.at(-1) === 'Meta AI is waiting for an admin to approve it joining this group.', 'approval: expected waiting reply, got ' + approvalPending.replies.at(-1))

const approvalListed = makeCtx({
  metadata: approvalMeta,
  addResult: [{ status: 'error', code: 409, jid: botJid }],
  pending: [{ jid: botJid }]
})
await ama.execute(approvalListed.ctx)
check(approvalListed.replies.at(-1) === 'Meta AI is waiting for an admin to approve it joining this group.', 'approval listed: expected waiting reply, got ' + approvalListed.replies.at(-1))

const approval421 = makeCtx({
  metadata: approvalMeta,
  addResult: [{ status: 'error', code: 421, jid: botJid }]
})
await ama.execute(approval421.ctx)
check(approval421.replies.at(-1) === 'Meta AI is waiting for an admin to approve it joining this group.', '421: expected waiting reply, got ' + approval421.replies.at(-1))
