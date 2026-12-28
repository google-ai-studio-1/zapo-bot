#!/usr/bin/env node
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import asPlugin from '../plugins/as.js'
import { buildVideoFilter, convertToAudioSticker, findBestEncode, parseWebpFirstFrameLength, parseWebpInfo } from '../src/audioSticker.js'

const runFile = promisify(execFile)

function fail(message) {
  console.error('FAIL: ' + message)
  process.exitCode = 1
}

function check(condition, message) {
  if (!condition) fail(message)
}

async function ffprobeJson(filePath, args) {
  const { stdout } = await runFile('ffprobe', ['-v', 'error', ...args, filePath])
  return stdout
}

async function oggDuration(filePath) {
  const out = await ffprobeJson(filePath, ['-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1'])
  return Number.parseFloat(out.trim())
}

const dir = await mkdtemp(join(tmpdir(), 'as-'))
const clipPath = join(dir, 'clip.mp4')
const silentPath = join(dir, 'silent.mp4')
await runFile('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x336699:size=240x320:rate=15:duration=7', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=7', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clipPath])
await runFile('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x993333:size=240x320:rate=15:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', silentPath])

try {
  const filter = buildVideoFilter(15)
  check(filter.includes('force_original_aspect_ratio=decrease'), 'filter: expected aspect-preserving scale')
  check(filter.includes('pad=512:512'), 'filter: expected a 512x512 pad')
  check(filter.includes('color=0x00000000'), 'filter: expected transparent padding')
  check(!filter.includes('crop'), 'filter: expected no crop')

  const outDir = join(dir, 'converted')
  const { mkdir } = await import('node:fs/promises')
  await mkdir(outDir)
  const converted = await convertToAudioSticker(clipPath, outDir, { durationSeconds: 7 })
  check(converted.seconds === 5, 'convert: expected the 5 second cut, got ' + converted.seconds)
  check(converted.visualSeconds === 6, 'convert: expected the 6 second visual, got ' + converted.visualSeconds)
  check(converted.firstFrameLength > 0, 'convert: expected a first frame length')
  const webpBytes = await readFile(converted.webpPath)
  check(webpBytes.length <= 480000, 'convert: expected the webp under 480 KB, got ' + webpBytes.length)
  check(parseWebpFirstFrameLength(webpBytes) === converted.firstFrameLength, 'convert: expected the parser to agree with the converter')
  const info = parseWebpInfo(webpBytes)
  check(info !== null, 'convert: expected a readable webp')
  check(info.width === 512 && info.height === 512, 'convert: expected a 512x512 sticker, got ' + info.width + 'x' + info.height)
  check(info.isAnimated === true, 'convert: expected an animated webp')
  check(info.hasAlpha === true, 'convert: expected an alpha channel for the transparent padding')
  const oggBytes = await readFile(converted.oggPath)
  check(oggBytes.toString('latin1', 0, 4) === 'OggS', 'convert: expected an ogg container')
  check(oggBytes.includes(Buffer.from('OpusHead')), 'convert: expected an opus stream')
  const oggSeconds = await oggDuration(converted.oggPath)
  check(oggSeconds >= 4.5 && oggSeconds <= 5.5, 'convert: expected about 5 seconds of audio, got ' + oggSeconds)

  const shortened = await convertToAudioSticker(clipPath, outDir, { durationSeconds: 7, maxWebpBytes: 30000 })
  check(shortened.seconds === 5, 'search: expected the audio to stay 5 seconds, got ' + shortened.seconds)
  check(shortened.visualSeconds === 6, 'search: expected the visual duration kept at 6 seconds, got ' + shortened.visualSeconds)
  const shortenedBytes = await readFile(shortened.webpPath)
  check(shortenedBytes.length <= 30000, 'search: expected the webp under the limit, got ' + shortenedBytes.length)

  const cappedResult = await findBestEncode(async () => 900000, 500000, 4)
  check(cappedResult === null, 'search: expected null when even the last frame step is over the limit')

  try {
    await convertToAudioSticker(silentPath, outDir, { durationSeconds: 2 })
    fail('no-audio: expected a throw')
  } catch (error) {
    check(error.code === 'no-audio', 'no-audio: expected the no-audio code, got ' + error.code)
  }

  try {
    await convertToAudioSticker(clipPath, outDir, { durationSeconds: 7, maxWebpBytes: 100 })
    fail('too-big: expected a throw')
  } catch (error) {
    check(error.code === 'too-big', 'too-big: expected the too-big code, got ' + error.code)
  }

  try {
    await convertToAudioSticker(clipPath, outDir, { ffmpegPath: '/nonexistent/ffmpeg' })
    fail('ffmpeg-missing: expected a throw')
  } catch (error) {
    check(error.code === 'ffmpeg-missing', 'ffmpeg-missing: expected the ffmpeg-missing code, got ' + error.code)
  }

  const sent = []
  const replies = []
  const uploads = []
  let uploadedWebp = null
  let uploadedOgg = null
  const clipBytes = await readFile(clipPath)
  const client = {
    message: {
      downloadToFile: async (source, filePath) => {
        await writeFile(filePath, clipBytes)
      },
      upload: async (source, options) => {
        const bytes = await readFile(source)
        uploads.push({ source, options })
        if (options.type === 'sticker') uploadedWebp = bytes
        if (options.type === 'ptt') uploadedOgg = bytes
        return {
          url: 'https://mmg.whatsapp.net/test',
          directPath: '/test/path',
          mediaKey: new Uint8Array(32).fill(1),
          fileSha256: new Uint8Array(32).fill(2),
          fileEncSha256: new Uint8Array(32).fill(3),
          fileLength: bytes.length,
          mediaKeyTimestamp: 1700000000,
          mimetype: options.mimetype,
          firstFrameSidecar: options.type === 'sticker' ? new Uint8Array([7, 7, 7]) : undefined,
          streamingSidecar: options.type === 'ptt' ? new Uint8Array([8, 8, 8]) : undefined
        }
      },
      send: async (jid, content, options) => {
        sent.push({ jid, content, options })
        return { id: 'test' }
      }
    }
  }
  const ctx = {
    client,
    event: {
      key: { remoteJid: '123@g.us', id: '1', fromMe: false },
      message: {
        extendedTextMessage: {
          text: '.as',
          contextInfo: {
            quotedMessage: {
              videoMessage: { width: 240, height: 320, seconds: 7, mimetype: 'video/mp4' }
            }
          }
        }
      }
    },
    args: [],
    chatJid: '123@g.us',
    isGroup: true,
    logger: { warn: () => {} },
    reply: async (text) => {
      replies.push(text)
    }
  }
  await asPlugin.execute(ctx)
  check(sent.length === 1, 'plugin: expected one send')
  check(uploads.length === 2, 'plugin: expected two uploads, got ' + uploads.length)
  check(uploads[0].options.type === 'sticker', 'plugin: expected the sticker upload first')
  check(uploads[0].options.mimetype === 'image/webp', 'plugin: expected the webp mimetype')
  check(uploads[0].options.firstFrameLength > 0, 'plugin: expected the first frame length passed to the upload')
  check(uploads[1].options.type === 'ptt', 'plugin: expected the voice-note style audio upload')
  check(uploads[1].options.mimetype === 'audio/ogg; codecs=opus', 'plugin: expected the opus mimetype')
  const sticker = sent[0].content.stickerMessage
  check(sticker !== undefined, 'plugin: expected a raw stickerMessage proto')
  check(sticker.width === 512 && sticker.height === 512, 'plugin: expected 512x512 in the proto')
  check(sticker.isAnimated === true, 'plugin: expected isAnimated true')
  check(sticker.mimetype === 'image/webp', 'plugin: expected the webp mimetype in the proto')
  check(sticker.firstFrameLength > 0, 'plugin: expected firstFrameLength in the proto')
  check(sticker.firstFrameSidecar?.length === 3, 'plugin: expected firstFrameSidecar in the proto')
  check(typeof sticker.stickerSentTs === 'number', 'plugin: expected stickerSentTs in the proto')
  check(sticker.audioMessage !== undefined, 'plugin: expected the nested audioMessage')
  check(sticker.audioMessage.mimetype === 'audio/ogg; codecs=opus', 'plugin: expected the opus mimetype in the audio')
  check(sticker.audioMessage.ptt === true, 'plugin: expected ptt true in the audio')
  check(sticker.audioMessage.seconds === 5, 'plugin: expected 5 audio seconds, got ' + sticker.audioMessage.seconds)
  check(parseWebpFirstFrameLength(uploadedWebp) > 0, 'plugin: expected an animated webp upload')
  check(uploadedOgg.toString('latin1', 0, 4) === 'OggS', 'plugin: expected an ogg upload')
  check(replies.at(-1) === 'Audio sticker sent.', 'plugin: expected the confirmation reply')

  sent.length = 0
  replies.length = 0
  const badClient = {
    message: {
      downloadToFile: async (source, filePath) => {
        await writeFile(filePath, Buffer.from('not a video'))
      },
      upload: client.message.upload,
      send: client.message.send
    }
  }
  await asPlugin.execute({ ...ctx, client: badClient })
  check(sent.length === 0, 'non-video: expected no send')
  check(replies.at(-1) === 'That is not a video. Send a video to turn it into an audio sticker.', 'non-video: expected the video-only reply')

  sent.length = 0
  replies.length = 0
  uploads.length = 0
  const wrappedCtx = {
    ...ctx,
    event: {
      key: { remoteJid: '123@g.us', id: '2', fromMe: false },
      message: {
        extendedTextMessage: {
          text: '.as',
          contextInfo: {
            quotedMessage: {
              associatedChildMessage: {
                message: { videoMessage: { width: 240, height: 320, seconds: 7, mimetype: 'video/mp4' } }
              }
            }
          }
        }
      }
    }
  }
  await asPlugin.execute(wrappedCtx)
  check(sent.length === 1, 'wrapped-quote: expected one send for a reply to a wrapped album video')
  check(replies.at(-1) === 'Audio sticker sent.', 'wrapped-quote: expected the confirmation reply')
} finally {
  await rm(dir, { recursive: true, force: true })
}

if (!process.exitCode) console.log('as tests passed')
