import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileTypeFromFile } from 'file-type'
import lp from '../plugins/lp.js'
import { extractFirstFrame, probeDurationSeconds, trimVideo } from '../src/livePhoto.js'

const dir = mkdtempSync(join(tmpdir(), 'lp-test-'))
const shortPath = join(dir, 'short.mp4')
const longPath = join(dir, 'long.mp4')
const jpgPath = join(dir, 'thumb.jpg')
const txtPath = join(dir, 'notes.txt')
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=16x16:rate=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', shortPath])
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=5:size=16x16:rate=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', longPath])
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=16x16:d=1', '-frames:v', '1', jpgPath])
writeFileSync(txtPath, 'hello\n')
const thumbBytes = readFileSync(jpgPath)

const sent = []
const replies = []
let fixture = shortPath
let downloadError = null
const client = {
  getCredentials: () => ({ meLid: '111@lid', meJid: '6281234567890@s.whatsapp.net' }),
  message: {
    downloadToFile: async (source, path) => {
      if (downloadError) throw downloadError
      copyFileSync(fixture, path)
    },
    send: async (jid, content, options) => {
      sent.push({ jid, content, options })
      return { id: 'parent-id' }
    }
  }
}

function makeCtx({ args = [], isGroup = false, message }) {
  return {
    args,
    isGroup,
    chatJid: '123@s.whatsapp.net',
    event: { message },
    client,
    logger: { warn() {} },
    reply: async (text) => { replies.push(text) }
  }
}

function quotedEvent(quoted) {
  return { extendedTextMessage: { text: '.lp', contextInfo: { quotedMessage: quoted } } }
}

function reset() {
  sent.length = 0
  replies.length = 0
}

fixture = shortPath
reset()
await lp.execute(makeCtx({
  message: quotedEvent({ videoMessage: { mimetype: 'video/mp4', caption: 'clip', seconds: 1, jpegThumbnail: thumbBytes } })
}))
assert.equal(sent.length, 2)
assert.equal(sent[0].jid, '123@s.whatsapp.net')
assert.equal(sent[0].content.type, 'image')
assert.equal(sent[0].content.mimetype, 'image/jpeg')
assert.equal(sent[0].content.caption, 'clip')
assert.equal(sent[1].content.type, 'video')
assert.equal(sent[1].content.mimetype, 'video/mp4')
assert.equal(sent[1].content.seconds, 1)
assert.equal(sent[1].content.motionPhotoPresentationOffsetMs, 0)
assert.equal(sent[1].content.caption, undefined)
assert.deepEqual(sent[1].content.messageContextInfo, {
  messageAssociation: {
    associationType: 12,
    parentMessageKey: { remoteJid: '123@s.whatsapp.net', id: 'parent-id', fromMe: true }
  }
})

fixture = shortPath
reset()
await lp.execute(makeCtx({
  isGroup: true,
  message: quotedEvent({ videoMessage: { mimetype: 'video/mp4', seconds: 1, jpegThumbnail: thumbBytes } })
}))
assert.equal(sent.length, 2)
assert.equal(sent[1].content.messageContextInfo.messageAssociation.parentMessageKey.participant, '111@lid')

fixture = longPath
reset()
await lp.execute(makeCtx({
  message: quotedEvent({ videoMessage: { mimetype: 'video/mp4', seconds: 5, jpegThumbnail: thumbBytes } })
}))
assert.equal(sent.length, 2)
assert.equal(sent[1].content.seconds, 3)

fixture = shortPath
reset()
await lp.execute(makeCtx({
  message: quotedEvent({ videoMessage: { mimetype: 'video/mp4', jpegThumbnail: thumbBytes } })
}))
assert.equal(sent.length, 2)
assert.equal(sent[1].content.seconds, 1)

fixture = shortPath
reset()
await lp.execute(makeCtx({
  message: quotedEvent({ videoMessage: { mimetype: 'video/mp4', seconds: 1 } })
}))
assert.equal(sent.length, 2)
assert.equal(sent[0].content.type, 'image')
assert.equal(sent[0].content.mimetype, 'image/jpeg')

fixture = shortPath
reset()
await lp.execute(makeCtx({
  message: quotedEvent({ videoMessage: { mimetype: 'video/mp4', seconds: 1, jpegThumbnail: Buffer.from('not an image') } })
}))
assert.equal(sent.length, 2)
assert.equal(sent[0].content.type, 'image')
assert.equal(sent[0].content.mimetype, 'image/jpeg')

fixture = shortPath
reset()
await lp.execute(makeCtx({
  message: { videoMessage: { mimetype: 'video/mp4', caption: '.lp', seconds: 1, jpegThumbnail: thumbBytes } }
}))
assert.equal(sent.length, 2)
assert.equal(sent[0].content.caption, undefined, 'the .lp caption is the command, not a caption to keep')

fixture = shortPath
reset()
await lp.execute(makeCtx({
  message: quotedEvent({ imageMessage: { mimetype: 'image/png', caption: 'hi' } })
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['Reply to a video with .lp.'])

fixture = txtPath
reset()
await lp.execute(makeCtx({
  message: quotedEvent({ documentMessage: { fileName: 'notes.txt', mimetype: 'text/plain' } })
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['That is not a video.'])

fixture = shortPath
downloadError = new Error('gone')
reset()
await lp.execute(makeCtx({
  message: quotedEvent({ videoMessage: { mimetype: 'video/mp4', seconds: 1, jpegThumbnail: thumbBytes } })
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['Could not download that message. It may have expired.'])
downloadError = null

fixture = shortPath
reset()
await lp.execute(makeCtx({
  message: quotedEvent({ viewOnceMessageV2: { message: { videoMessage: { mimetype: 'video/mp4', seconds: 1, jpegThumbnail: thumbBytes } } } })
}))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['That message is already view once.'])

fixture = shortPath
reset()
await lp.execute(makeCtx({ message: { conversation: '.lp' } }))
assert.equal(sent.length, 0)
assert.deepEqual(replies, ['Reply to a video with .lp.'])

const trimmedPath = join(dir, 'trimmed.mp4')
await trimVideo(longPath, trimmedPath, 3)
const trimmedSeconds = await probeDurationSeconds(trimmedPath)
assert.ok(trimmedSeconds !== null && trimmedSeconds <= 3.5 && trimmedSeconds >= 2.5, `trimmed video is ${trimmedSeconds}s, expected about 3s`)

const framePath = join(dir, 'frame.jpg')
await extractFirstFrame(shortPath, framePath)
assert.equal((await fileTypeFromFile(framePath))?.mime, 'image/jpeg')

const longSeconds = await probeDurationSeconds(longPath)
assert.ok(longSeconds !== null && longSeconds >= 4.9 && longSeconds <= 5.1, `long fixture is ${longSeconds}s, expected 5s`)
