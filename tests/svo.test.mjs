import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import svo from '../plugins/svo.js'

const dir = mkdtempSync(join(tmpdir(), 'svo-test-'))
const pngPath = join(dir, 'red.png')
const mp4Path = join(dir, 'clip.mp4')
const wavPath = join(dir, 'tone.wav')
const txtPath = join(dir, 'notes.txt')
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=16x16:d=1', '-frames:v', '1', pngPath])
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=16x16:rate=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mp4Path])
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-ac', '1', '-ar', '48000', wavPath])
writeFileSync(txtPath, 'hello\n')

const sent = []
const replies = []
let fixture = pngPath
let downloadError = null
const client = {
  message: {
    downloadToFile: async (source, path) => {
      if (downloadError) throw downloadError
      copyFileSync(fixture, path)
    },
    send: async (jid, content, options) => {
      sent.push({ jid, content, options })
      return { id: 'test' }
    }
  }
}

function makeCtx({ args = [], message }) {
  return {
    args,
    chatJid: '123@s.whatsapp.net',
    event: { message },
    client,
    logger: { warn() {} },
    reply: async (text) => { replies.push(text) }
  }
}

function quotedEvent(quoted) {
  return { extendedTextMessage: { text: '.svo', contextInfo: { quotedMessage: quoted } } }
}

fixture = pngPath
sent.length = 0
replies.length = 0
await svo.execute(makeCtx({
  message: quotedEvent({ imageMessage: { mimetype: 'image/png', caption: 'hi' } })
}))
assert.equal(sent.length, 1)
assert.equal(sent[0].jid, '123@s.whatsapp.net')
assert.equal(sent[0].content.type, 'image')
assert.equal(sent[0].content.mimetype, 'image/png')
assert.equal(sent[0].content.caption, 'hi')
assert.deepEqual(sent[0].options, { viewOnce: true })

fixture = mp4Path
sent.length = 0
replies.length = 0
await svo.execute(makeCtx({
  message: quotedEvent({ videoMessage: { mimetype: 'video/mp4', caption: 'clip', gifPlayback: true, seconds: 1 } })
}))
assert.equal(sent.length, 1)
assert.equal(sent[0].content.type, 'video')
assert.equal(sent[0].content.mimetype, 'video/mp4')
assert.equal(sent[0].content.caption, 'clip')
assert.equal(sent[0].content.gifPlayback, true)
assert.equal(sent[0].content.seconds, 1)
assert.deepEqual(sent[0].options, { viewOnce: true })

fixture = wavPath
sent.length = 0
replies.length = 0
const waveform = new Uint8Array([1, 2, 3])
await svo.execute(makeCtx({
  message: quotedEvent({ audioMessage: { mimetype: 'audio/x-wav', ptt: true, seconds: 1, waveform } })
}))
assert.equal(sent.length, 1)
assert.equal(sent[0].content.type, 'audio')
assert.equal(sent[0].content.ptt, true)
assert.equal(sent[0].content.seconds, 1)
assert.deepEqual(sent[0].content.waveform, waveform)
assert.deepEqual(sent[0].options, { viewOnce: true })

sent.length = 0
replies.length = 0
await svo.execute(makeCtx({
  message: quotedEvent({ conversation: 'secret text' })
}))
assert.equal(sent.length, 1)
assert.deepEqual(sent[0].content, {
  viewOnceMessageV2: { message: { extendedTextMessage: { text: 'secret text', viewOnce: true } } }
})
assert.equal(sent[0].options, undefined)

sent.length = 0
replies.length = 0
await svo.execute(makeCtx({ args: ['hello', 'world'], message: { conversation: '.svo hello world' } }))
assert.equal(sent.length, 1)
assert.deepEqual(sent[0].content, {
  viewOnceMessageV2: { message: { extendedTextMessage: { text: 'hello world', viewOnce: true } } }
})

sent.length = 0
replies.length = 0
await svo.execute(makeCtx({
  message: quotedEvent({ extendedTextMessage: { text: 'already once', viewOnce: true } })
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['That message is already view once.'])

sent.length = 0
replies.length = 0
await svo.execute(makeCtx({
  message: quotedEvent({ viewOnceMessage: { message: { imageMessage: { mimetype: 'image/png' } } } })
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['That message is already view once.'])

sent.length = 0
replies.length = 0
await svo.execute(makeCtx({
  message: quotedEvent({ imageMessage: { mimetype: 'image/png', viewOnce: true } })
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['That message is already view once.'])

sent.length = 0
replies.length = 0
await svo.execute(makeCtx({ message: { conversation: '.svo' } }))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['Reply to a video, image, audio, voice note or text with .svo.'])

fixture = txtPath
sent.length = 0
replies.length = 0
await svo.execute(makeCtx({
  message: quotedEvent({ documentMessage: { fileName: 'notes.txt', mimetype: 'text/plain' } })
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['That document is not a video, image or audio.'])

fixture = pngPath
downloadError = new Error('gone')
sent.length = 0
replies.length = 0
await svo.execute(makeCtx({
  message: quotedEvent({ imageMessage: { mimetype: 'image/png' } })
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['Could not download that message. It may have expired.'])
downloadError = null

fixture = pngPath
sent.length = 0
replies.length = 0
await svo.execute(makeCtx({
  message: { imageMessage: { mimetype: 'image/png', caption: '.svo' } }
}))
assert.equal(sent.length, 1)
assert.equal(sent[0].content.type, 'image')
assert.equal(sent[0].content.caption, undefined, 'the .svo caption is the command, not a caption to keep')
assert.deepEqual(sent[0].options, { viewOnce: true })
