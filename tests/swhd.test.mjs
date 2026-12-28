#!/usr/bin/env node
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import swhd from '../plugins/swhd.js'

function fail(message) {
  console.error('FAIL: ' + message)
  process.exitCode = 1
}

function check(condition, message) {
  if (!condition) fail(message)
}

const runFile = promisify(execFile)
const fixtureDir = await mkdtemp(join(tmpdir(), 'swhd-test-'))
const mkvPath = join(fixtureDir, 'input.mkv')
await runFile('ffmpeg', [
  '-y',
  '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=10',
  '-c:v', 'libx264',
  mkvPath
])
const slowStart = await readFile(mkvPath)
await rm(fixtureDir, { recursive: true, force: true })

function topBoxes(buffer) {
  const boxes = []
  let offset = 0
  while (offset + 8 <= buffer.length) {
    const size = buffer.readUInt32BE(offset)
    const type = buffer.toString('latin1', offset + 4, offset + 8)
    boxes.push({ type, start: offset, size })
    if (size < 8) break
    offset += size
  }
  return boxes
}

let sentMediaBytes = null
let sentMediaPath = null
const sent = []
const replies = []

function makeClient(downloadBytes) {
  return {
    message: {
      downloadToFile: async (source, filePath) => {
        const { writeFile } = await import('node:fs/promises')
        await writeFile(filePath, downloadBytes)
      },
      send: async (jid, content, options) => {
        sent.push({ jid, content, options })
        sentMediaPath = content.media
        sentMediaBytes = await readFile(content.media)
        return { id: 'test' }
      }
    }
  }
}

function makeCtx(downloadBytes) {
  return {
    client: makeClient(downloadBytes),
    event: { key: { remoteJid: '123@g.us', id: '1', fromMe: false }, message: { documentMessage: { mimetype: 'video/x-matroska' } } },
    args: [],
    chatJid: '123@g.us',
    isGroup: true,
    logger: { warn: () => {} },
    reply: async (text) => {
      replies.push(text)
    }
  }
}

function reset() {
  sent.length = 0
  replies.length = 0
  sentMediaBytes = null
  sentMediaPath = null
}

await swhd.execute(makeCtx(slowStart))
check(sent.length === 1, 'slow-start: expected one send')
check(sent[0].content.type === 'video', 'slow-start: expected a video send')
check(sent[0].content.mimetype === 'video/mp4', 'slow-start: expected the video mimetype')
check(sent[0].content.gifPlayback === false, 'slow-start: expected gifPlayback false')
const sentTypes = topBoxes(sentMediaBytes).map((entry) => entry.type)
check(sentTypes.includes('moov') && sentTypes.includes('mdat') && sentTypes.indexOf('moov') < sentTypes.indexOf('mdat'), 'mkv: expected faststart mp4 with moov before mdat')
reset()
await swhd.execute(makeCtx(Buffer.from('not a video document')))
check(sent.length === 0, 'non-video: expected no send')
check(replies.at(-1) === 'That document is not a video. Send a document with a video mimetype.', 'non-video: expected the video-only reply')

reset()
const wrappedCtx = {
  client: makeClient(slowStart),
  event: {
    key: { remoteJid: '123@g.us', id: '9', fromMe: false },
    message: {
      extendedTextMessage: {
        text: '.swhd',
        contextInfo: {
          quotedMessage: {
            associatedChildMessage: {
              message: { documentMessage: { mimetype: 'video/x-matroska' } }
            }
          }
        }
      }
    }
  },
  args: [],
  chatJid: '123@g.us',
  isGroup: true,
  logger: { warn: () => {} },
  reply: async (text) => { replies.push(text) }
}
await swhd.execute(wrappedCtx)
check(sent.length === 1, 'wrapped-quote: expected one send for a reply to a wrapped album document')
check(sent[0].content.type === 'video', 'wrapped-quote: expected a video send')

if (!process.exitCode) console.log('swhd tests passed')
