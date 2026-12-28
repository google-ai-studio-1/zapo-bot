import jgcPlugin from '../plugins/jgc.js'

function fail(message) {
  console.error('FAIL: ' + message)
  process.exitCode = 1
}

function check(condition, message) {
  if (!condition) fail(message)
}

const code = 'LaoEZshkhUJFZMXuIWdtre'
const groupJid = '120363123456789012@g.us'
const subject = 'Test Group'

function makeCtx({ args, preview, join } = {}) {
  const calls = { preview: [], join: [] }
  const replies = []
  const client = {
    group: {
      queryGroupInviteInfo: async (c) => {
        calls.preview.push(c)
        return preview(c)
      },
      joinGroupViaLink: async (c) => {
        calls.join.push(c)
        return join(c)
      }
    }
  }
  const ctx = {
    client,
    event: { key: { remoteJid: '6281234567890@s.whatsapp.net', id: '1', fromMe: false, isGroup: false }, message: {} },
    args,
    chatJid: '6281234567890@s.whatsapp.net',
    senderJid: '6281234567890@s.whatsapp.net',
    isGroup: false,
    logger: { warn: () => {} },
    reply: async (text) => { replies.push(text) }
  }
  return { ctx, calls, replies }
}

const okPreview = async () => ({ subject, size: 5, hasPendingMembershipRequest: false })
const okJoin = async () => ({ status: 'joined', groupJid })

const joined = makeCtx({ args: ['https://chat.whatsapp.com/' + code], preview: okPreview, join: okJoin })
await jgcPlugin.execute(joined.ctx)
check(joined.calls.preview[0] === code, 'joined: expected the preview with the code from the url')
check(joined.calls.join[0] === code, 'joined: expected the join with the code from the url')
check(joined.replies.at(-1) === 'Joined ' + subject + '.', 'joined: expected the joined reply, got ' + joined.replies.at(-1))

const pending = makeCtx({ args: ['https://chat.whatsapp.com/' + code], preview: okPreview, join: async () => ({ status: 'pending', groupJid }) })
await jgcPlugin.execute(pending.ctx)
check(pending.replies.at(-1) === 'Join request sent to ' + subject + '. Waiting for an admin to approve it.', 'pending: expected the approval reply, got ' + pending.replies.at(-1))

const bare = makeCtx({ args: [code], preview: okPreview, join: okJoin })
await jgcPlugin.execute(bare.ctx)
check(bare.calls.join[0] === code, 'bare: expected a bare code to work')
check(bare.replies.at(-1) === 'Joined ' + subject + '.', 'bare: expected the joined reply')

const invitePath = makeCtx({ args: ['https://chat.whatsapp.com/invite/' + code], preview: okPreview, join: okJoin })
await jgcPlugin.execute(invitePath.ctx)
check(invitePath.calls.join[0] === code, 'invite-path: expected the /invite/ url form to work')

const noArgs = makeCtx({ args: [], preview: okPreview, join: okJoin })
await jgcPlugin.execute(noArgs.ctx)
check(noArgs.calls.preview.length === 0 && noArgs.calls.join.length === 0, 'no-args: expected no calls without a link')
check(noArgs.replies.at(-1) === 'Send the group invite link: .jgc https://chat.whatsapp.com/<code>', 'no-args: expected the usage reply, got ' + noArgs.replies.at(-1))

const changedLink = makeCtx({ args: ['https://whatsapp.com/join-group/' + code], preview: okPreview, join: okJoin })
await jgcPlugin.execute(changedLink.ctx)
check(changedLink.calls.join[0] === code, 'changed-link: expected the code from a link with a different host and path')
check(changedLink.replies.at(-1) === 'Joined ' + subject + '.', 'changed-link: expected the joined reply')

const badText = makeCtx({ args: ['hello'], preview: async () => { throw new Error('group.queryGroupInviteInfo iq failed (404: not-found)') }, join: okJoin })
await jgcPlugin.execute(badText.ctx)
check(badText.calls.preview[0] === 'hello', 'bad-text: expected the word to reach the server for validation')
check(badText.calls.join.length === 0, 'bad-text: expected no join for a bad code')
check(badText.replies.at(-1) === 'That invite link is invalid or expired. Ask a group admin for a fresh link.', 'bad-text: expected the invalid reply, got ' + badText.replies.at(-1))

const badPreview = makeCtx({ args: ['https://chat.whatsapp.com/' + code], preview: async () => { throw new Error('group.queryGroupInviteInfo iq failed (404: not-found)') }, join: okJoin })
await jgcPlugin.execute(badPreview.ctx)
check(badPreview.calls.join.length === 0, 'bad-preview: expected no join for an invalid link')
check(badPreview.replies.at(-1) === 'That invite link is invalid or expired. Ask a group admin for a fresh link.', 'bad-preview: expected the invalid reply, got ' + badPreview.replies.at(-1))

const alreadyWaiting = makeCtx({ args: ['https://chat.whatsapp.com/' + code], preview: async () => ({ subject, size: 5, hasPendingMembershipRequest: true }), join: okJoin })
await jgcPlugin.execute(alreadyWaiting.ctx)
check(alreadyWaiting.calls.join.length === 0, 'already-waiting: expected no join when a request is pending')
check(alreadyWaiting.replies.at(-1) === 'The bot already asked to join ' + subject + ' and is waiting for an admin to approve it.', 'already-waiting: expected the pending reply, got ' + alreadyWaiting.replies.at(-1))

const conflict = makeCtx({ args: ['https://chat.whatsapp.com/' + code], preview: okPreview, join: async () => { throw new Error('group.joinViaLink iq failed (409: conflict)') } })
await jgcPlugin.execute(conflict.ctx)
check(conflict.replies.at(-1) === 'The bot is already a member of ' + subject + ', or already has a join request waiting for approval.', 'conflict: expected the already-member reply, got ' + conflict.replies.at(-1))

const forbidden = makeCtx({ args: ['https://chat.whatsapp.com/' + code], preview: okPreview, join: async () => { throw new Error('group.joinViaLink iq failed (403: forbidden)') } })
await jgcPlugin.execute(forbidden.ctx)
check(forbidden.replies.at(-1) === 'WhatsApp refused the join. The bot was probably removed from this group before, or the group is full. Ask an admin to add the bot back directly.', 'forbidden: expected the refused reply, got ' + forbidden.replies.at(-1))

const notFound = makeCtx({ args: ['https://chat.whatsapp.com/' + code], preview: okPreview, join: async () => { throw new Error('group.joinViaLink iq failed (404: not-found)') } })
await jgcPlugin.execute(notFound.ctx)
check(notFound.replies.at(-1) === 'That invite link is invalid or expired. Ask a group admin for a fresh link.', 'not-found: expected the invalid reply, got ' + notFound.replies.at(-1))

const failed = makeCtx({ args: ['https://chat.whatsapp.com/' + code], preview: okPreview, join: async () => { throw new Error('group.joinViaLink iq failed (500: internal-error)') } })
await jgcPlugin.execute(failed.ctx)
check(failed.replies.at(-1).startsWith('Could not join the group ('), 'failed: expected the generic failure reply, got ' + failed.replies.at(-1))
check(failed.replies.at(-1).includes('500'), 'failed: expected the server error in the reply')

const previewFails = makeCtx({ args: ['https://chat.whatsapp.com/' + code], preview: async () => { throw new Error('timeout') }, join: okJoin })
await jgcPlugin.execute(previewFails.ctx)
check(previewFails.calls.join.length === 1, 'preview-fails: expected the join to continue when the preview fails')
check(previewFails.replies.at(-1) === 'Joined ' + groupJid + '.', 'preview-fails: expected the group jid as fallback, got ' + previewFails.replies.at(-1))

if (!process.exitCode) console.log('jgc tests passed')
