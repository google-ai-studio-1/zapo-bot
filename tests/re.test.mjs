import assert from 'node:assert/strict'
import re from '../plugins/re.js'

const LINK = 'https://whatsapp.com/channel/0029VbAo3iNAjPXTxx0Luv33/1059'
const JID = '120363123456789@newsletter'

let fetchResult = { jid: JID, name: 'Test Channel' }
let fetchError = null
let reactError = null
const calls = { fetch: [], react: [] }
const replies = []
const ctx = {
  args: [],
  client: {
    newsletter: {
      fetchByInvite: async (code) => {
        calls.fetch.push(code)
        if (fetchError) throw fetchError
        return fetchResult
      },
      react: async (input) => {
        calls.react.push(input)
        if (reactError) throw reactError
        return { stanzaId: 'stanza-1' }
      }
    }
  },
  logger: { warn() {} },
  reply: async (text) => { replies.push(text) }
}

function reset() {
  fetchResult = { jid: JID, name: 'Test Channel' }
  fetchError = null
  reactError = null
  calls.fetch.length = 0
  calls.react.length = 0
  replies.length = 0
}

ctx.args = [LINK, '🗿']
await re.execute(ctx)
assert.deepEqual(calls.fetch, ['0029VbAo3iNAjPXTxx0Luv33'])
assert.deepEqual(calls.react, [{ newsletterJid: JID, parentMessageServerId: 1059, reactionCode: '🗿' }])
assert.deepEqual(replies, ['Reacted 🗿 to Test Channel.'])

reset()
ctx.args = ['🗿', LINK]
await re.execute(ctx)
assert.deepEqual(calls.react, [{ newsletterJid: JID, parentMessageServerId: 1059, reactionCode: '🗿' }], 'emoji before the link was not handled')

reset()
ctx.args = []
await re.execute(ctx)
assert.deepEqual(replies, ['React to a message: reply with .re <emoji>, or .re https://whatsapp.com/channel/<code>/<number> <emoji>'])
assert.equal(calls.fetch.length, 0, 'no args still looked the channel up')

reset()
ctx.args = [LINK]
await re.execute(ctx)
assert.deepEqual(replies, ['React to a message: reply with .re <emoji>, or .re https://whatsapp.com/channel/<code>/<number> <emoji>'])
assert.equal(calls.fetch.length, 0, 'missing emoji still looked the channel up')

reset()
ctx.args = ['https://whatsapp.com/channel/0029VbAo3iNAjPXTxx0Luv33', '🗿']
await re.execute(ctx)
assert.deepEqual(replies, ['React to a message: reply with .re <emoji>, or .re https://whatsapp.com/channel/<code>/<number> <emoji>'])
assert.equal(calls.fetch.length, 0, 'link without a post number still looked the channel up')

reset()
ctx.args = ['0029VbAo3iNAjPXTxx0Luv33', '🗿']
await re.execute(ctx)
assert.deepEqual(replies, ['React to a message: reply with .re <emoji>, or .re https://whatsapp.com/channel/<code>/<number> <emoji>'])
assert.equal(calls.fetch.length, 0, 'bare code still looked the channel up')

reset()
fetchError = new Error('404 not found')
ctx.args = [LINK, '🗿']
await re.execute(ctx)
assert.deepEqual(replies, ['That channel link is invalid or expired. Ask the channel admin for a fresh link.'])
assert.equal(calls.react.length, 0, 'failed fetch still reacted')

reset()
fetchError = new Error('server exploded')
ctx.args = [LINK, '🗿']
await re.execute(ctx)
assert.deepEqual(replies, ['Could not look up that channel (server exploded). Try again.'])

reset()
fetchResult = { jid: null, name: null }
ctx.args = [LINK, '🗿']
await re.execute(ctx)
assert.deepEqual(replies, ['That channel link is invalid or expired. Ask the channel admin for a fresh link.'])

reset()
reactError = new Error('404 post gone')
ctx.args = [LINK, '🗿']
await re.execute(ctx)
assert.deepEqual(replies, ['That channel post was not found. Check the link and try again.'])

reset()
reactError = new Error('403 forbidden')
ctx.args = [LINK, '🗿']
await re.execute(ctx)
assert.deepEqual(replies, ['Could not react to that post (403 forbidden).'])

reset()
fetchResult = { jid: JID, name: null }
ctx.args = [LINK, '🗿']
await re.execute(ctx)
assert.deepEqual(replies, ['Reacted 🗿 to ' + JID + '.'])

reset()
ctx.args = [LINK, '😂😂😂😂']
await re.execute(ctx)
assert.deepEqual(replies, ['Send only one emoji.'])
assert.equal(calls.fetch.length, 0, 'many emojis in one arg still looked the channel up')
assert.equal(calls.react.length, 0, 'many emojis in one arg still reacted')

reset()
ctx.args = [LINK, '😂', '😂']
await re.execute(ctx)
assert.deepEqual(replies, ['Send only one emoji.'])
assert.equal(calls.fetch.length, 0, 'space-separated emojis still looked the channel up')
assert.equal(calls.react.length, 0, 'space-separated emojis still reacted')

reset()
ctx.args = [LINK, 'hello']
await re.execute(ctx)
assert.deepEqual(replies, ['Send only one emoji.'])
assert.equal(calls.fetch.length, 0, 'non-emoji text still looked the channel up')
assert.equal(calls.react.length, 0, 'non-emoji text still reacted')

reset()
ctx.args = [LINK, 'a']
await re.execute(ctx)
assert.deepEqual(replies, ['Send only one emoji.'])
assert.equal(calls.react.length, 0, 'single non-emoji char still reacted')

reset()
ctx.args = [LINK, '👍🏽']
await re.execute(ctx)
assert.deepEqual(calls.react, [{ newsletterJid: JID, parentMessageServerId: 1059, reactionCode: '👍🏽' }], 'skin-tone emoji was rejected')
assert.deepEqual(replies, ['Reacted 👍🏽 to Test Channel.'])

reset()
ctx.args = [LINK, '👨‍👩‍👧']
await re.execute(ctx)
assert.deepEqual(calls.react, [{ newsletterJid: JID, parentMessageServerId: 1059, reactionCode: '👨‍👩‍👧' }], 'ZWJ emoji was rejected')
assert.deepEqual(replies, ['Reacted 👨‍👩‍👧 to Test Channel.'])


const sentReactions = []
ctx.client.message = { send: async (jid, content) => { sentReactions.push({ jid, content }); return { id: 'r1' } } }
ctx.chatJid = '120363999@g.us'
ctx.senderJids = ['628111@s.whatsapp.net']
ctx.event = { message: { extendedTextMessage: { text: '.re 🔥', contextInfo: { stanzaId: 'ABC123', participant: '628222@s.whatsapp.net', quotedMessage: { conversation: 'halo' } } } } }
reset()
ctx.args = ['🔥']
await re.execute(ctx)
assert.equal(sentReactions.length, 1, 'group reply: expected one reaction send')
assert.equal(sentReactions[0].content.type, 'reaction')
assert.equal(sentReactions[0].content.emoji, '🔥')
assert.equal(sentReactions[0].content.target.id, 'ABC123')
assert.equal(sentReactions[0].content.target.participant, '628222@s.whatsapp.net')
assert.deepEqual(replies, ['Reacted 🔥.'])

ctx.chatJid = JID
ctx.event = { message: { extendedTextMessage: { text: '.re 🔥', contextInfo: { stanzaId: '1059', quotedMessage: { conversation: 'post' } } } } }
reset()
ctx.args = ['🔥']
await re.execute(ctx)
assert.deepEqual(calls.react, [{ newsletterJid: JID, parentMessageServerId: 1059, reactionCode: '🔥' }], 'channel reply: expected newsletter react')
assert.deepEqual(replies, ['Reacted 🔥.'])

console.log('re tests passed')
