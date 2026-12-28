import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import { editChatMessage, isNewsletterJid, replyToChat, sendToChat } from '../src/chatSend.js'
import { downloadMediaToFile } from '../src/newsletterMedia.js'
import { createRouter } from '../src/router.js'
import menu from '../plugins/menu.js'
import exportPlugin from '../plugins/export.js'
import ptv from '../plugins/ptv.js'
import tvn from '../plugins/tvn.js'
import asPlugin from '../plugins/as.js'
import lp from '../plugins/lp.js'
import svo from '../plugins/svo.js'
import swhd from '../plugins/swhd.js'
import allow from '../plugins/allow.js'
import meta from '../plugins/meta.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const channelJid = '120363415234971896@newsletter'
const dmJid = '628555666777@s.whatsapp.net'
const ownerJid = '6281234567890@s.whatsapp.net'

const dir = mkdtempSync(join(tmpdir(), 'channel-test-'))
const clipPath = join(dir, 'clip.mp4')
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x336699:size=240x320:rate=15:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clipPath])
const audioPath = join(dir, 'tone.mp3')
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2', '-c:a', 'libmp3lame', audioPath])

function makeClient(fixturePath) {
  const calls = { messageSends: [], newsletterSends: [], newsletterEdits: [], uploads: [], queries: [] }
  const client = {
    lowlevel: {
      query: async (node) => {
        calls.queries.push(node)
        return {
          tag: 'iq',
          attrs: { type: 'result' },
          content: [
            {
              tag: 'media_conn',
              attrs: { auth: 'test-auth', ttl: '3600' },
              content: [
                { tag: 'host', attrs: { hostname: 'media.example.com' } },
                { tag: 'host', attrs: { hostname: 'fallback.example.com', type: 'fallback' } }
              ]
            }
          ]
        }
      }
    },
    message: {
      send: async (jid, content, options) => {
        calls.messageSends.push({ jid, content, options })
        return { id: 'msg-1' }
      },
      downloadToFile: async (source, path) => {
        copyFileSync(fixturePath, path)
      },
      upload: async (path, options) => {
        calls.uploads.push({ path, options })
        return {
          url: 'https://example.com/x',
          directPath: '/x',
          mediaKey: new Uint8Array(32),
          fileSha256: new Uint8Array(32),
          fileEncSha256: new Uint8Array(32),
          fileLength: 10,
          mediaKeyTimestamp: 1
        }
      }
    },
    newsletter: {
      fetch: async (jid) => ({ jid, name: 'cukurukuk', viewerRole: 'OWNER' }),
      send: async (jid, content, options) => {
        calls.newsletterSends.push({ jid, content, options })
        return { id: 'nl-1' }
      },
      editMessage: async (jid, parentMessageId, content) => {
        calls.newsletterEdits.push({ jid, parentMessageId, content })
        return { id: parentMessageId }
      }
    }
  }
  return { client, calls }
}

function makeCtx({ client, chatJid = channelJid, isGroup = false, isOwner = true, args = [], message = { conversation: '.x' }, plugins = new Map(), db = {} }) {
  const replies = []
  const ctx = {
    client,
    db,
    args,
    chatJid,
    isGroup,
    isOwner,
    senderJid: ownerJid,
    senderJids: [ownerJid],
    ownerJid,
    plugins,
    pluginsDir: join(root, 'plugins'),
    event: { key: { remoteJid: chatJid, id: 'cmd-1', fromMe: true }, message },
    logger: { info() {}, warn() {}, error() {} },
    reply: async (text) => {
      replies.push(text)
      return { id: 'ack-1' }
    }
  }
  return { ctx, replies }
}

async function withFetchStub(handler, run) {
  const original = globalThis.fetch
  const requests = []
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    return handler(url, options)
  }
  try {
    await run(requests)
  } finally {
    globalThis.fetch = original
  }
}

function uploadResponse() {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      url: 'https://media.example.com/uploaded',
      direct_path: '/v/uploaded',
      handle: 'handle-1'
    })
  }
}

assert.equal(isNewsletterJid(channelJid), true)
assert.equal(isNewsletterJid(dmJid), false)
assert.equal(isNewsletterJid(null), false)

{
  const { client, calls } = makeClient(clipPath)
  await sendToChat(client, dmJid, 'hi', { quote: { key: {} } })
  assert.equal(calls.messageSends.length, 1)
  assert.equal(calls.newsletterSends.length, 0)
  await sendToChat(client, channelJid, 'hi', { quote: { key: {} }, mentions: [dmJid] })
  assert.equal(calls.newsletterSends.length, 1)
  assert.deepEqual(calls.newsletterSends[0].options, {})
  await sendToChat(client, channelJid, 'hi', { contextInfo: { mentionedJid: [dmJid] } })
  assert.deepEqual(calls.newsletterSends[1].options, { contextInfo: { mentionedJid: [dmJid] } })
  await replyToChat(client, dmJid, { key: { id: 'e1' } }, 'yo')
  assert.deepEqual(calls.messageSends[1].options, { quote: { key: { id: 'e1' } } })
  await replyToChat(client, channelJid, { key: { id: 'e1' } }, 'yo')
  assert.equal(calls.newsletterSends[2].content, 'yo')
  await editChatMessage(client, dmJid, 'm1', 'edited', 'lid-1@lid')
  assert.deepEqual(calls.messageSends[2].options, { editKey: { id: 'm1', participant: 'lid-1@lid' } })
  await editChatMessage(client, channelJid, 'nl-9', 'edited', 'lid-1@lid')
  assert.deepEqual(calls.newsletterEdits, [{ jid: channelJid, parentMessageId: 'nl-9', content: 'edited' }])
}

{
  const { client, calls } = makeClient(clipPath)
  const plugins = new Map([
    ['ping', { execute: async (ctx) => { await ctx.reply('pong') } }],
    ['boom', { execute: async () => { throw new Error('kaboom') } }]
  ])
  const router = createRouter({
    getClient: () => client,
    db: {},
    plugins,
    pluginsDir: '.',
    access: { isOwner: () => true, canRun: async () => true },
    getOwnerJid: () => ownerJid,
    logger: { info() {}, warn() {}, error() {} },
    startedAt: Date.now() - 60000
  })
  const now = Math.floor(Date.now() / 1000)
  await router({ key: { remoteJid: channelJid, id: 'r1', fromMe: true }, message: { conversation: '.ping' }, timestampSeconds: now })
  assert.equal(calls.newsletterSends.length, 1)
  assert.equal(calls.newsletterSends[0].content, 'pong')
  assert.equal(calls.messageSends.length, 0)
  await router({ key: { remoteJid: channelJid, id: 'r2', fromMe: true }, message: { conversation: '.boom' }, timestampSeconds: now })
  assert.equal(calls.newsletterSends.length, 2)
  assert.equal(calls.newsletterSends[1].content, 'An error occurred while running that command.')
  assert.equal(calls.messageSends.length, 0)
}

{
  const { client, calls } = makeClient(clipPath)
  const plugins = new Map([
    ['gpp', { name: 'gpp', description: 'Get a profile picture', usage: '.gpp' }],
    ['ptv', { name: 'ptv', description: 'Video note', usage: '.ptv' }]
  ])
  const { ctx } = makeCtx({ client, plugins })
  await menu.execute(ctx)
  assert.equal(calls.messageSends.length, 0)
  assert.equal(calls.newsletterSends.length, 1)
  assert.equal(calls.newsletterSends[0].content, 'Command Catalog\n\n.gpp\n.ptv')
}

{
  const { client, calls } = makeClient(clipPath)
  const plugins = new Map([['swhd', { name: 'swhd', file: 'swhd.js' }]])
  const { ctx, replies } = makeCtx({ client, plugins, args: ['swhd'] })
  await exportPlugin.execute(ctx)
  assert.equal(calls.messageSends.length, 0)
  assert.equal(calls.newsletterSends.length, 0)
  assert.deepEqual(replies, ['Channels do not support code block messages. Use .export in a chat or group.'])
}

{
  const { client, calls } = makeClient(clipPath)
  const message = { extendedTextMessage: { text: '.ptv', contextInfo: { participant: channelJid, quotedMessage: { videoMessage: { seconds: 2, mimetype: 'video/mp4' } } } } }
  const { ctx, replies } = makeCtx({ client, message, args: [] })
  await ptv.execute(ctx)
  assert.equal(calls.messageSends.length, 0)
  assert.equal(calls.newsletterSends.length, 1)
  assert.equal(calls.newsletterSends[0].content.type, 'ptv')
  assert.deepEqual(replies, [])
}

{
  const { client, calls } = makeClient(audioPath)
  const message = { extendedTextMessage: { text: '.tvn', contextInfo: { participant: channelJid, quotedMessage: { audioMessage: { seconds: 2, mimetype: 'audio/mpeg', ptt: false } } } } }
  const { ctx, replies } = makeCtx({ client, message, args: [] })
  await tvn.execute(ctx)
  assert.equal(calls.messageSends.length, 0)
  assert.equal(calls.newsletterSends.length, 1)
  assert.equal(calls.newsletterSends[0].content.type, 'audio')
  assert.equal(calls.newsletterSends[0].content.ptt, true)
  assert.deepEqual(replies, [])
}

{
  const { client, calls } = makeClient(clipPath)
  const message = { extendedTextMessage: { text: '.as', contextInfo: { participant: channelJid, quotedMessage: { videoMessage: { seconds: 2, mimetype: 'video/mp4' } } } } }
  const { ctx, replies } = makeCtx({ client, message, args: [] })
  await withFetchStub(async () => uploadResponse(), async (requests) => {
    await asPlugin.execute(ctx)
    assert.equal(requests.length, 1)
    assert.ok(requests[0].url.startsWith('https://media.example.com/newsletter/newsletter-ptt/'))
    assert.ok(requests[0].url.includes('auth=test-auth'))
    assert.equal(requests[0].options.method, 'POST')
  })
  assert.equal(calls.messageSends.length, 0)
  assert.equal(calls.uploads.length, 0)
  assert.equal(calls.queries.length, 1)
  assert.equal(calls.newsletterSends.length, 1)
  const sticker = calls.newsletterSends[0].content
  assert.equal(sticker.type, 'sticker')
  assert.equal(sticker.mimetype, 'image/webp')
  assert.equal(sticker.audioMessage.url, 'https://media.example.com/uploaded')
  assert.equal(sticker.audioMessage.directPath, '/v/uploaded')
  assert.equal(sticker.audioMessage.mimetype, 'audio/ogg; codecs=opus')
  assert.equal(sticker.audioMessage.ptt, true)
  assert.ok(sticker.audioMessage.fileSha256 instanceof Uint8Array)
  assert.ok(sticker.audioMessage.fileLength > 0)
  assert.ok(replies.includes('Audio sticker sent.'))
}

{
  const { client, calls } = makeClient(clipPath)
  const message = { extendedTextMessage: { text: '.lp', contextInfo: { participant: channelJid, quotedMessage: { videoMessage: { seconds: 2, mimetype: 'video/mp4', caption: 'clip caption' } } } } }
  const { ctx, replies } = makeCtx({ client, message, args: [] })
  await withFetchStub(async () => uploadResponse(), async (requests) => {
    await lp.execute(ctx)
    assert.equal(requests.length, 1)
    assert.ok(requests[0].url.startsWith('https://media.example.com/newsletter/newsletter-video/'))
  })
  assert.equal(calls.messageSends.length, 0)
  assert.equal(calls.newsletterSends.length, 2)
  assert.equal(calls.newsletterSends[0].content.type, 'image')
  assert.equal(calls.newsletterSends[0].content.caption, 'clip caption')
  const child = calls.newsletterSends[1]
  assert.equal(child.content.videoMessage.url, 'https://media.example.com/uploaded')
  assert.equal(child.content.videoMessage.directPath, '/v/uploaded')
  assert.equal(child.content.videoMessage.motionPhotoPresentationOffsetMs, 0)
  assert.deepEqual(child.content.messageContextInfo, {
    messageAssociation: {
      associationType: 12,
      parentMessageKey: { remoteJid: channelJid, id: 'nl-1', fromMe: true }
    }
  })
  assert.deepEqual(child.options, { additionalAttributes: { media_id: 'handle-1' } })
  assert.deepEqual(replies, [])
}

{
  const { client, calls } = makeClient(clipPath)
  const message = { extendedTextMessage: { text: '.swhd', contextInfo: { participant: channelJid, quotedMessage: { documentMessage: { mimetype: 'video/mp4', fileName: 'clip.mp4' } } } } }
  const { ctx, replies } = makeCtx({ client, message, args: [] })
  await swhd.execute(ctx)
  assert.equal(calls.messageSends.length, 0)
  assert.equal(calls.newsletterSends.length, 1)
  assert.equal(calls.newsletterSends[0].content.type, 'video')
  assert.deepEqual(replies, [])
}

{
  const { client, calls } = makeClient(clipPath)
  const message = { extendedTextMessage: { text: `.swhd ${channelJid}`, contextInfo: { participant: dmJid, quotedMessage: { documentMessage: { mimetype: 'video/mp4', fileName: 'clip.mp4' } } } } }
  const { ctx, replies } = makeCtx({ client, chatJid: dmJid, message, args: [channelJid] })
  await swhd.execute(ctx)
  assert.equal(calls.messageSends.length, 0)
  assert.equal(calls.newsletterSends.length, 1)
  assert.equal(calls.newsletterSends[0].jid, channelJid)
  assert.equal(calls.newsletterSends[0].content.type, 'video')
  assert.deepEqual(replies, ['Video sent to cukurukuk.'])
}

{
  const { client, calls } = makeClient(clipPath)
  client.newsletter.fetch = async (jid) => ({ jid, name: 'other', viewerRole: 'SUBSCRIBER' })
  const message = { extendedTextMessage: { text: `.swhd ${channelJid}`, contextInfo: { participant: dmJid, quotedMessage: { documentMessage: { mimetype: 'video/mp4', fileName: 'clip.mp4' } } } } }
  const { ctx, replies } = makeCtx({ client, chatJid: dmJid, message, args: [channelJid] })
  await swhd.execute(ctx)
  assert.equal(calls.newsletterSends.length, 0)
  assert.deepEqual(replies, ['The bot is not an admin of that channel, so it cannot post there.'])
}

{
  const { client } = makeClient(clipPath)
  const { createHash } = await import('node:crypto')
  const { readFileSync } = await import('node:fs')
  const bytes = readFileSync(clipPath)
  const fileSha256 = new Uint8Array(createHash('sha256').update(bytes).digest())
  const source = { videoMessage: { url: 'https://media.example.com/clip', directPath: '/v/clip', fileSha256, mimetype: 'video/mp4' } }
  const outPath = join(dir, 'downloaded.mp4')
  await withFetchStub(
    async () => ({ ok: true, status: 200, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }),
    async (requests) => {
      await downloadMediaToFile(client, source, outPath)
      assert.equal(requests.length, 1)
      assert.equal(requests[0].url, 'https://media.example.com/clip')
    }
  )
  assert.deepEqual(readFileSync(outPath), bytes)
}

for (const [plugin, text] of [
  [svo, 'View once does not work in a channel.']
]) {
  const { client, calls } = makeClient(clipPath)
  const { ctx, replies } = makeCtx({ client })
  await plugin.execute(ctx)
  assert.deepEqual(replies, [text])
  assert.equal(calls.messageSends.length, 0)
  assert.equal(calls.newsletterSends.length, 0)
}

{
  const { client } = makeClient(clipPath)
  const added = []
  const db = { addAllow: async (kind, jid) => { added.push([kind, jid]) }, removeAllow: async () => {}, isAllowed: async () => false }
  const { ctx, replies } = makeCtx({ client, db })
  await allow.execute(ctx)
  assert.deepEqual(added, [['channel', channelJid]])
  assert.deepEqual(replies, ['This channel is now allowed. The bot will reply to commands posted here.'])
}

{
  const calls = { messageSends: [], newsletterSends: [], newsletterEdits: [] }
  class FakeClient extends EventEmitter {
    constructor() {
      super()
      this.bot = {
        listBots: async () => [{ jid: '13135550002@s.whatsapp.net', fbidJid: '867051314767696@bot', isDefault: true }],
        sendPrompt: async () => ({ id: 'prompt-chan-1' })
      }
      this.message = {
        send: async (jid, text, options) => {
          calls.messageSends.push({ jid, text, options })
          return { id: 'msg-1' }
        }
      }
      this.newsletter = {
        send: async (jid, content) => {
          calls.newsletterSends.push({ jid, content })
          return { id: 'nl-ack-1' }
        },
        editMessage: async (jid, parentMessageId, content) => {
          calls.newsletterEdits.push({ jid, parentMessageId, content })
          return { id: parentMessageId }
        }
      }
    }

    getCredentials() {
      return { meJid: '6281@s.whatsapp.net', meLid: 'lid-1@lid' }
    }
  }
  const client = new FakeClient()
  meta.setClient(client, { info() {}, warn() {}, error() {} })
  const replies = []
  const ctx = {
    args: ['hello'],
    isOwner: true,
    chatJid: channelJid,
    client,
    logger: { warn() {} },
    reply: async (text) => {
      replies.push(text)
      return { id: 'nl-ack-1' }
    }
  }
  await meta.execute(ctx)
  assert.deepEqual(replies, ['Asking Meta AI...'])
  client.emit('message', { key: { remoteJid: '13135550002@s.whatsapp.net', fromMe: false }, message: { conversation: 'The answer' } })
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls.messageSends.length, 0)
  assert.deepEqual(calls.newsletterEdits, [{ jid: channelJid, parentMessageId: 'nl-ack-1', content: 'The answer' }])
}

console.log('channel test passed')
