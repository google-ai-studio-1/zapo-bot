import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileTypeFromFile } from 'file-type'
import ptv from '../plugins/ptv.js'
import { circleFitSize, probeDurationSeconds, probeVideoSize } from '../src/livePhoto.js'

const dir = mkdtempSync(join(tmpdir(), 'ptv-test-'))
const shortPath = join(dir, 'short.mp4')
const longPath = join(dir, 'long65.mp4')
const fracPath = join(dir, 'frac.mp4')
const widePath = join(dir, 'wide.mp4')
const movPath = join(dir, 'clip.mov')
const txtPath = join(dir, 'notes.txt')
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=16x16:rate=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', shortPath])
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=65:size=16x16:rate=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', longPath])
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1.5:size=16x16:rate=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', fracPath])
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=64x36:rate=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', widePath])
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=16x16:rate=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', movPath])
writeFileSync(txtPath, 'hello\n')

const sent = []
const replies = []
let fixture = shortPath
let downloadError = null
let sendError = null
let saveSent = false
const client = {
  message: {
    downloadToFile: async (source, path) => {
      if (downloadError) throw downloadError
      copyFileSync(fixture, path)
    },
    send: async (jid, content, options) => {
      if (sendError) throw sendError
      if (saveSent) copyFileSync(content.media, join(dir, 'sent-media.mp4'))
      sent.push({ jid, content, options })
      return { id: 'ptv-id' }
    }
  }
}

function makeCtx({ args = [], message }) {
  return {
    args,
    isGroup: false,
    chatJid: '123@s.whatsapp.net',
    event: { message },
    client,
    logger: { warn() {} },
    reply: async (text) => { replies.push(text) }
  }
}

function quotedEvent(quoted) {
  return { extendedTextMessage: { text: '.ptv', contextInfo: { quotedMessage: quoted } } }
}

function reset() {
  sent.length = 0
  replies.length = 0
}

fixture = shortPath
reset()
await ptv.execute(makeCtx({
  message: quotedEvent({ videoMessage: { mimetype: 'video/mp4', seconds: 1 } })
}))
assert.equal(sent.length, 1)
assert.equal(sent[0].jid, '123@s.whatsapp.net')
assert.equal(sent[0].content.type, 'ptv')
assert.equal(sent[0].content.mimetype, 'video/mp4')
assert.equal(sent[0].content.seconds, 1)
assert.equal(sent[0].content.caption, undefined)
assert.equal(sent[0].content.gifPlayback, undefined)
assert.ok(Buffer.isBuffer(sent[0].content.jpegThumbnail))
assert.ok(sent[0].content.jpegThumbnail.length > 0)
const thumbPath = join(dir, 'sent-thumb.jpg')
writeFileSync(thumbPath, sent[0].content.jpegThumbnail)
assert.equal((await fileTypeFromFile(thumbPath))?.mime, 'image/jpeg')

fixture = longPath
reset()
await ptv.execute(makeCtx({
  message: quotedEvent({ videoMessage: { mimetype: 'video/mp4', seconds: 65 } })
}))
assert.equal(sent.length, 1)
assert.equal(sent[0].content.type, 'ptv')
assert.equal(sent[0].content.seconds, 65)

fixture = longPath
reset()
await ptv.execute(makeCtx({
  message: quotedEvent({ videoMessage: { mimetype: 'video/mp4' } })
}))
assert.equal(sent.length, 1)
assert.equal(sent[0].content.seconds, 65)

fixture = shortPath
reset()
await ptv.execute(makeCtx({
  message: quotedEvent({ ptvMessage: { mimetype: 'video/mp4', seconds: 1 } })
}))
assert.equal(sent.length, 1)
assert.equal(sent[0].content.type, 'ptv')
assert.equal(sent[0].content.seconds, 1)

fixture = shortPath
reset()
await ptv.execute(makeCtx({
  message: { videoMessage: { mimetype: 'video/mp4', caption: '.ptv', seconds: 1 } }
}))
assert.equal(sent.length, 1)
assert.equal(sent[0].content.caption, undefined, 'the .ptv caption is the command, not a caption to keep')

fixture = shortPath
reset()
await ptv.execute(makeCtx({
  message: quotedEvent({ imageMessage: { mimetype: 'image/png', caption: 'hi' } })
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['Reply to a video with .ptv.'])

fixture = txtPath
reset()
await ptv.execute(makeCtx({
  message: quotedEvent({ documentMessage: { fileName: 'notes.txt', mimetype: 'text/plain' } })
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['That is not a video.'])

fixture = shortPath
downloadError = new Error('gone')
reset()
await ptv.execute(makeCtx({
  message: quotedEvent({ videoMessage: { mimetype: 'video/mp4', seconds: 1 } })
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['Could not download that message. It may have expired.'])
downloadError = null

fixture = shortPath
reset()
await ptv.execute(makeCtx({
  message: quotedEvent({ viewOnceMessageV2: { message: { videoMessage: { mimetype: 'video/mp4', seconds: 1 } } } })
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['That message is already view once.'])

fixture = shortPath
reset()
await ptv.execute(makeCtx({ message: { conversation: '.ptv' } }))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['Reply to a video with .ptv.'])

fixture = fracPath
reset()
await ptv.execute(makeCtx({
  message: quotedEvent({ videoMessage: { mimetype: 'video/mp4' } })
}))
assert.equal(sent.length, 1)
assert.equal(sent[0].content.seconds, 1, 'fractional probe durations are floored to whole seconds')

fixture = shortPath
sendError = new Error('media upload failed')
reset()
await ptv.execute(makeCtx({
  message: quotedEvent({ videoMessage: { mimetype: 'video/mp4', seconds: 1 } })
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['Could not send the video note: media upload failed'])
sendError = null

assert.deepEqual(circleFitSize(16, 9, 1080), { width: 940, height: 528, x: 70, y: 276 })
assert.deepEqual(circleFitSize(9, 16, 1080), { width: 528, height: 940, x: 276, y: 70 })
assert.deepEqual(circleFitSize(1, 1, 1080), { width: 762, height: 762, x: 159, y: 159 })
assert.deepEqual(circleFitSize(4, 3, 1080), { width: 864, height: 648, x: 108, y: 216 })
for (const fit of [circleFitSize(16, 9, 1080), circleFitSize(9, 16, 1080), circleFitSize(1, 1, 1080), circleFitSize(4, 3, 1080)]) {
  const halfDiag = Math.sqrt((fit.width / 2) ** 2 + (fit.height / 2) ** 2)
  assert.ok(halfDiag <= 540 && halfDiag > 535, `fitted corners sit inside the 540px circle, got ${halfDiag}`)
}

assert.deepEqual(await probeVideoSize(widePath), { width: 64, height: 36 })
assert.equal(await probeVideoSize(txtPath), null)

fixture = widePath
saveSent = true
reset()
await ptv.execute(makeCtx({
  args: ['--fit'],
  message: quotedEvent({ videoMessage: { mimetype: 'video/mp4', seconds: 1 } })
}))
saveSent = false
assert.equal(sent.length, 1)
assert.equal(sent[0].content.type, 'ptv')
assert.equal(sent[0].content.mimetype, 'video/mp4')
assert.equal(sent[0].content.seconds, 1)
const fittedSize = await probeVideoSize(join(dir, 'sent-media.mp4'))
assert.ok(fittedSize !== null)
assert.equal(fittedSize.width, fittedSize.height, 'fit output is a square canvas')
assert.equal(fittedSize.width, 64, 'canvas comes from the source longest side')
assert.ok((await probeDurationSeconds(join(dir, 'sent-media.mp4'))) >= 0.9, 'fit keeps the duration')

fixture = movPath
reset()
await ptv.execute(makeCtx({
  args: ['--fit'],
  message: quotedEvent({ videoMessage: { mimetype: 'video/quicktime', seconds: 1 } })
}))
assert.equal(sent.length, 1)
assert.equal(sent[0].content.mimetype, 'video/mp4', 'fit output is always mp4')

fixture = shortPath
reset()
await ptv.execute(makeCtx({
  args: ['--nope'],
  message: quotedEvent({ videoMessage: { mimetype: 'video/mp4', seconds: 1 } })
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['Usage: .ptv [--fit] (reply to a video)'])

fixture = shortPath
reset()
await ptv.execute(makeCtx({
  args: ['--fit'],
  message: quotedEvent({ imageMessage: { mimetype: 'image/png', caption: 'hi' } })
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['Reply to a video with .ptv.'])

const longSeconds = await probeDurationSeconds(longPath)
assert.ok(longSeconds !== null && longSeconds >= 64.9 && longSeconds <= 65.1, `long fixture is ${longSeconds}s, expected 65s`)
