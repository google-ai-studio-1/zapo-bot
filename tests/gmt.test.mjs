import gmt from '../plugins/gmt.js'

function check(condition, message) {
  if (!condition) {
    console.error('FAIL: ' + message)
    process.exitCode = 1
  }
}

const groupJid = '120363123456789012@g.us'

function makeCtx({ isGroup = true, args = ['Moderator'], sendError = null } = {}) {
  const sends = []
  const replies = []
  const ctx = {
    client: {
      message: {
        send: async (jid, content, options) => {
          sends.push({ jid, content, options })
          if (sendError) throw sendError
          return { id: 'sent1' }
        }
      }
    },
    args,
    chatJid: groupJid,
    isGroup,
    logger: { warn: () => {} },
    reply: async (text) => { replies.push(text) }
  }
  return { ctx, sends, replies }
}

const ok = makeCtx()
await gmt.execute(ok.ctx)
check(ok.sends.length === 1 && ok.sends[0].jid === groupJid, 'group: expected one send to the group')
check(ok.sends[0].content.protocolMessage.type === 30, 'group: expected GROUP_MEMBER_LABEL_CHANGE type')
check(ok.sends[0].content.protocolMessage.memberLabel.label === 'Moderator', 'group: expected the tag label')
check(typeof ok.sends[0].content.protocolMessage.memberLabel.labelTimestamp === 'number', 'group: expected a label timestamp')
check(ok.sends[0].options.customNodes[0].tag === 'meta', 'group: expected meta custom node')
check(ok.sends[0].options.customNodes[0].attrs.appdata === 'member_tag', 'group: expected member_tag appdata')
check(ok.replies.at(-1) === 'Your member tag in this group is now "Moderator".', 'group: expected success reply')

const dm = makeCtx({ isGroup: false })
await gmt.execute(dm.ctx)
check(dm.sends.length === 0, 'dm: expected no send outside a group')
check(dm.replies.at(-1) === 'This command only works inside a group.', 'dm: expected group-only reply')

const empty = makeCtx({ args: [] })
await gmt.execute(empty.ctx)
check(empty.sends.length === 0 && empty.replies.at(-1) === 'Usage: .gmt <tag>', 'empty: expected usage reply')

const tooLong = makeCtx({ args: ['a'.repeat(31)] })
await gmt.execute(tooLong.ctx)
check(tooLong.sends.length === 0, 'too long: expected no send over 30 characters')
check(tooLong.replies.at(-1) === 'Member tags can be at most 30 characters.', 'too long: expected limit reply')

const special = makeCtx({ args: ['admin!'] })
await gmt.execute(special.ctx)
check(special.sends.length === 0, 'special: expected no send with special characters')

const failed = makeCtx({ sendError: new Error('479') })
await gmt.execute(failed.ctx)
check(failed.replies.at(-1) === 'Could not set your member tag (479).', 'failed: expected error reply, got ' + failed.replies.at(-1))

if (!process.exitCode) console.log('gmt tests passed')
