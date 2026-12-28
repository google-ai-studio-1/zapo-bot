import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import gpp from '../plugins/gpp.js'

const dir = mkdtempSync(join(tmpdir(), 'gpp-test-'))
const jpgPath = join(dir, 'pic.jpg')
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=8x8:rate=1:duration=0.1', '-frames:v', '1', '-q:v', '2', jpgPath])
const jpegBytes = readFileSync(jpgPath)

const sent = []
const replies = []
const pictureCalls = []
const newsletterFetchCalls = []
const newsletterSent = []
let pictureResult = { url: 'https://example.com/pic.jpg' }
let pictureError = null
let fetchResult = { ok: true, status: 200, bytes: jpegBytes }
let sendError = null
let newsletterMetadata = { jid: '120363415234971896@newsletter', picture: { url: 'https://example.com/pic.jpg' } }
let newsletterFetchError = null
let newsletterSendError = null
const client = {
  profile: {
    getProfilePicture: async (jid, type) => {
      pictureCalls.push({ jid, type })
      if (pictureError) throw pictureError
      return pictureResult
    }
  },
  newsletter: {
    fetch: async (jid, options) => {
      newsletterFetchCalls.push({ jid, options })
      if (newsletterFetchError) throw newsletterFetchError
      return newsletterMetadata
    },
    send: async (jid, content) => {
      if (newsletterSendError) throw newsletterSendError
      newsletterSent.push({ jid, content })
      return { id: 'gpp-newsletter-id' }
    }
  },
  message: {
    send: async (jid, content, options) => {
      if (sendError) throw sendError
      sent.push({ jid, content, options })
      return { id: 'gpp-id' }
    }
  }
}

const realFetch = globalThis.fetch
globalThis.fetch = async (url) => ({
  ok: fetchResult.ok,
  status: fetchResult.status,
  arrayBuffer: async () => fetchResult.bytes
})

function makeCtx({ isGroup, chatJid, message }) {
  return {
    args: [],
    isGroup,
    chatJid,
    event: { message },
    client,
    logger: { warn() {} },
    reply: async (text) => { replies.push(text) }
  }
}

function reset() {
  sent.length = 0
  replies.length = 0
  pictureCalls.length = 0
  newsletterFetchCalls.length = 0
  newsletterSent.length = 0
  pictureResult = { url: 'https://example.com/pic.jpg' }
  pictureError = null
  fetchResult = { ok: true, status: 200, bytes: jpegBytes }
  sendError = null
  newsletterMetadata = { jid: '120363415234971896@newsletter', picture: { url: 'https://example.com/pic.jpg' } }
  newsletterFetchError = null
  newsletterSendError = null
}

function groupTagMessage(taggedJid) {
  return { extendedTextMessage: { text: '.gpp', contextInfo: { mentionedJid: [taggedJid] } } }
}

function replyMessage(participantJid) {
  return { extendedTextMessage: { text: '.gpp', contextInfo: { participant: participantJid, quotedMessage: { conversation: 'hi' } } } }
}

reset()
await gpp.execute(makeCtx({
  isGroup: true,
  chatJid: '123456789@g.us',
  message: groupTagMessage('628111222333@s.whatsapp.net')
}))
assert.equal(sent.length, 1)
assert.deepEqual(pictureCalls, [{ jid: '628111222333@s.whatsapp.net', type: 'image' }])
assert.equal(sent[0].jid, '123456789@g.us')
assert.equal(sent[0].content.type, 'image')
assert.equal(sent[0].content.mimetype, 'image/jpeg')
assert.ok(Buffer.isBuffer(sent[0].content.media))
assert.equal(sent[0].content.media[0], 0xff)
assert.equal(sent[0].content.media[1], 0xd8)
assert.deepEqual(replies, [])

reset()
await gpp.execute(makeCtx({
  isGroup: true,
  chatJid: '123456789@g.us',
  message: replyMessage('119735853293653:1@lid')
}))
assert.equal(sent.length, 1)
assert.deepEqual(pictureCalls, [{ jid: '119735853293653:1@lid', type: 'image' }])
assert.deepEqual(replies, [])

reset()
await gpp.execute(makeCtx({
  isGroup: true,
  chatJid: '123456789@g.us',
  message: { extendedTextMessage: { text: '.gpp', contextInfo: { mentionedJid: ['628111222333@s.whatsapp.net'], participant: '119735853293653:1@lid', quotedMessage: { conversation: 'hi' } } } }
}))
assert.equal(sent.length, 1)
assert.deepEqual(pictureCalls, [{ jid: '628111222333@s.whatsapp.net', type: 'image' }])

reset()
await gpp.execute(makeCtx({
  isGroup: true,
  chatJid: '123456789@g.us',
  message: { extendedTextMessage: { text: '.gpp', contextInfo: {} } }
}))
assert.equal(sent.length, 1)
assert.deepEqual(pictureCalls, [{ jid: '123456789@g.us', type: 'image' }])
assert.equal(sent[0].jid, '123456789@g.us')
assert.deepEqual(replies, [])

reset()
pictureResult = {}
await gpp.execute(makeCtx({
  isGroup: true,
  chatJid: '123456789@g.us',
  message: { extendedTextMessage: { text: '.gpp', contextInfo: {} } }
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['This group has no profile picture.'])

reset()
await gpp.execute(makeCtx({
  isGroup: false,
  chatJid: '628555666777@s.whatsapp.net',
  message: replyMessage('628555666777@s.whatsapp.net')
}))
assert.equal(sent.length, 1)
assert.deepEqual(pictureCalls, [{ jid: '628555666777@s.whatsapp.net', type: 'image' }])
assert.deepEqual(replies, [])

reset()
await gpp.execute(makeCtx({
  isGroup: false,
  chatJid: '628555666777@s.whatsapp.net',
  message: { conversation: '.gpp' }
}))
assert.equal(sent.length, 1)
assert.deepEqual(pictureCalls, [{ jid: '628555666777@s.whatsapp.net', type: 'image' }])

reset()
pictureResult = {}
await gpp.execute(makeCtx({
  isGroup: false,
  chatJid: '628555666777@s.whatsapp.net',
  message: { conversation: '.gpp' }
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['That person has no profile picture.'])

reset()
pictureError = new Error('iq error')
await gpp.execute(makeCtx({
  isGroup: false,
  chatJid: '628555666777@s.whatsapp.net',
  message: { conversation: '.gpp' }
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['Could not get their profile picture: iq error'])

reset()
fetchResult = { ok: false, status: 404, bytes: jpegBytes }
await gpp.execute(makeCtx({
  isGroup: false,
  chatJid: '628555666777@s.whatsapp.net',
  message: { conversation: '.gpp' }
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['Could not download their profile picture.'])

reset()
fetchResult = { ok: true, status: 200, bytes: Buffer.from('hello\n') }
await gpp.execute(makeCtx({
  isGroup: false,
  chatJid: '628555666777@s.whatsapp.net',
  message: { conversation: '.gpp' }
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['Could not download their profile picture.'])

reset()
sendError = new Error('send failed')
await gpp.execute(makeCtx({
  isGroup: false,
  chatJid: '628555666777@s.whatsapp.net',
  message: { conversation: '.gpp' }
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['Could not send their profile picture: send failed'])

reset()
await gpp.execute(makeCtx({
  isGroup: false,
  chatJid: '120363415234971896@newsletter',
  message: { conversation: '.gpp' }
}))
assert.equal(sent.length, 0)
assert.deepEqual(pictureCalls, [])
assert.deepEqual(newsletterFetchCalls, [{ jid: '120363415234971896@newsletter', options: { fetchFullImage: true } }])
assert.equal(newsletterSent.length, 1)
assert.equal(newsletterSent[0].jid, '120363415234971896@newsletter')
assert.equal(newsletterSent[0].content.type, 'image')
assert.equal(newsletterSent[0].content.mimetype, 'image/jpeg')
assert.deepEqual(replies, [])

reset()
await gpp.execute(makeCtx({
  isGroup: false,
  chatJid: '120363415234971896@newsletter',
  message: replyMessage('278696233590887@lid')
}))
assert.deepEqual(pictureCalls, [])
assert.deepEqual(newsletterFetchCalls, [{ jid: '120363415234971896@newsletter', options: { fetchFullImage: true } }])
assert.equal(newsletterSent.length, 1)
assert.equal(newsletterSent[0].content.type, 'image')
assert.deepEqual(replies, [])

reset()
newsletterMetadata = { jid: '120363415234971896@newsletter', preview: { url: 'https://example.com/pic.jpg' } }
await gpp.execute(makeCtx({
  isGroup: false,
  chatJid: '120363415234971896@newsletter',
  message: { conversation: '.gpp' }
}))
assert.equal(newsletterSent.length, 1)
assert.equal(newsletterSent[0].content.type, 'image')
assert.deepEqual(replies, [])

reset()
newsletterMetadata = { jid: '120363415234971896@newsletter' }
await gpp.execute(makeCtx({
  isGroup: false,
  chatJid: '120363415234971896@newsletter',
  message: { conversation: '.gpp' }
}))
assert.equal(newsletterSent.length, 1)
assert.equal(newsletterSent[0].content, 'This channel has no profile picture.')
assert.deepEqual(replies, [])

reset()
newsletterFetchError = new Error('mex error')
await gpp.execute(makeCtx({
  isGroup: false,
  chatJid: '120363415234971896@newsletter',
  message: { conversation: '.gpp' }
}))
assert.equal(newsletterSent.length, 1)
assert.equal(newsletterSent[0].content, 'Could not get their profile picture: mex error')
assert.deepEqual(replies, [])

reset()
newsletterSendError = new Error('not admin')
await gpp.execute(makeCtx({
  isGroup: false,
  chatJid: '120363415234971896@newsletter',
  message: { conversation: '.gpp' }
}))
assert.equal(newsletterSent.length, 0)
assert.deepEqual(replies, [])

globalThis.fetch = realFetch
