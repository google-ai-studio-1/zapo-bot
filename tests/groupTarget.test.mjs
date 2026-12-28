import assert from 'node:assert/strict'
import { extractGroupJidArg, resolveChatTarget, resolveTargetGroup } from '../src/groupTarget.js'

assert.deepEqual(extractGroupJidArg(['hello', 'world']), { targetJid: null, rest: ['hello', 'world'] })
assert.deepEqual(extractGroupJidArg(['999@g.us', 'hello']), { targetJid: '999@g.us', rest: ['hello'] })
assert.deepEqual(extractGroupJidArg(['hello', '999@g.us']), { targetJid: '999@g.us', rest: ['hello'] })
assert.deepEqual(extractGroupJidArg(['111@g.us', '222@g.us', 'hi']), { targetJid: '111@g.us', rest: ['hi'] })
assert.deepEqual(extractGroupJidArg(['123@s.whatsapp.net']), { targetJid: null, rest: ['123@s.whatsapp.net'] })

const replies = []
let groups = [{ jid: '999@g.us', subject: 'Target Group' }]
let listError = null
let listCalls = 0
function makeCtx({ chatJid = '111@g.us', isGroup = true } = {}) {
  return {
    chatJid,
    isGroup,
    client: {
      group: {
        queryAllGroups: async () => {
          listCalls += 1
          if (listError) throw listError
          return groups
        }
      }
    },
    logger: { warn() {} },
    reply: async (text) => { replies.push(text) }
  }
}

let target = await resolveTargetGroup(makeCtx(), null, true)
assert.deepEqual(target, { targetJid: '111@g.us', targetName: null, isOther: false })
assert.equal(listCalls, 0, 'same chat needs no group lookup')

replies.length = 0
target = await resolveTargetGroup(makeCtx({ chatJid: '123@s.whatsapp.net', isGroup: false }), null, true)
assert.equal(target, null)
assert.deepEqual(replies, ['This command only works inside a group.'])

replies.length = 0
target = await resolveTargetGroup(makeCtx({ chatJid: '123@s.whatsapp.net', isGroup: false }), null, false)
assert.deepEqual(target, { targetJid: '123@s.whatsapp.net', targetName: null, isOther: false })

replies.length = 0
target = await resolveTargetGroup(makeCtx(), '111@g.us', true)
assert.deepEqual(target, { targetJid: '111@g.us', targetName: null, isOther: false })
assert.equal(listCalls, 0, 'explicit current group JID needs no group lookup')

replies.length = 0
target = await resolveTargetGroup(makeCtx(), '999@g.us', true)
assert.deepEqual(target, { targetJid: '999@g.us', targetName: 'Target Group', isOther: true })
assert.equal(listCalls, 1)

replies.length = 0
target = await resolveTargetGroup(makeCtx(), '555@g.us', true)
assert.equal(target, null)
assert.deepEqual(replies, ['The bot is not a member of that group. Use .agc to see the groups it joined.'])

replies.length = 0
listError = new Error('network down')
target = await resolveTargetGroup(makeCtx(), '999@g.us', true)
assert.equal(target, null)
assert.deepEqual(replies, ['Could not load the group list.'])

listError = null
const chatCallsBefore = listCalls
replies.length = 0
target = await resolveChatTarget(makeCtx(), null)
assert.deepEqual(target, { targetJid: '111@g.us', targetName: null, isOther: false })
assert.equal(listCalls, chatCallsBefore, 'no target needs no lookup')

replies.length = 0
target = await resolveChatTarget(makeCtx({ chatJid: '123@s.whatsapp.net', isGroup: false }), null)
assert.deepEqual(target, { targetJid: '123@s.whatsapp.net', targetName: null, isOther: false })

replies.length = 0
target = await resolveChatTarget(makeCtx(), '999@g.us')
assert.deepEqual(target, { targetJid: '999@g.us', targetName: 'Target Group', isOther: true })

replies.length = 0
const phoneCallsBefore = listCalls
target = await resolveChatTarget(makeCtx(), '62895700747718')
assert.deepEqual(target, { targetJid: '62895700747718@s.whatsapp.net', targetName: '62895700747718', isOther: true })
assert.equal(listCalls, phoneCallsBefore, 'phone target needs no group lookup')

replies.length = 0
target = await resolveChatTarget(makeCtx(), '62895700747718@s.whatsapp.net')
assert.deepEqual(target, { targetJid: '62895700747718@s.whatsapp.net', targetName: '62895700747718', isOther: true })

replies.length = 0
target = await resolveChatTarget(makeCtx({ chatJid: '62895700747718@s.whatsapp.net', isGroup: false }), '62895700747718')
assert.deepEqual(target, { targetJid: '62895700747718@s.whatsapp.net', targetName: null, isOther: false })

replies.length = 0
target = await resolveChatTarget(makeCtx(), 'not-a-jid')
assert.equal(target, null)
assert.deepEqual(replies, ['That is not a group JID, channel JID or a phone number. Use .agc for groups or .ach for channels the bot joined.'])

replies.length = 0
target = await resolveChatTarget(makeCtx(), '123')
assert.equal(target, null)
assert.deepEqual(replies, ['That is not a group JID, channel JID or a phone number. Use .agc for groups or .ach for channels the bot joined.'])
