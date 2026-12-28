#!/usr/bin/env node
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import asPlugin from '../plugins/as.js'
import { convertImageToStaticSticker, extractSavedAudio, parseWebpInfo } from '../src/audioSticker.js'
import { hasSavedAudio, takeAudio } from '../src/savedAudio.js'

const runFile = promisify(execFile)

function fail(message) {
  console.error('FAIL: ' + message)
  process.exitCode = 1
}

function check(condition, message) {
  if (!condition) fail(message)
}

const dir = await mkdtemp(join(tmpdir(), 'as-save-'))
const voicePath = join(dir, 'voice.ogg')
const shortMp3Path = join(dir, 'short.mp3')
const photoPath = join(dir, 'photo.png')
const clipPath = join(dir, 'clip.mp4')
await runFile('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=12', '-c:a', 'libopus', '-b:a', '64k', '-ac', '1', '-ar', '48000', voicePath])
await runFile('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=3', '-c:a', 'libmp3lame', '-b:a', '128k', shortMp3Path])
await runFile('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x336699:size=240x320:rate=1:duration=1', '-frames:v', '1', photoPath])
await runFile('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x336699:size=240x320:rate=15:duration=7', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=7', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clipPath])

const voiceBytes = await readFile(voicePath)
const shortMp3Bytes = await readFile(shortMp3Path)
const photoBytes = await readFile(photoPath)

try {
  const outDir = join(dir, 'converted')
  const { mkdir } = await import('node:fs/promises')
  await mkdir(outDir)

  const savedLong = await extractSavedAudio(voicePath, outDir)
  check(savedLong.seconds === 10, 'extract: expected the 12 second voice note cut to 10, got ' + savedLong.seconds)
  const oggBytes = await readFile(savedLong.oggPath)
  check(oggBytes.toString('latin1', 0, 4) === 'OggS', 'extract: expected an ogg container')
  check(oggBytes.includes(Buffer.from('OpusHead')), 'extract: expected an opus stream')

  const savedShort = await extractSavedAudio(shortMp3Path, outDir)
  check(savedShort.seconds === 3, 'extract: expected the 3 second mp3 kept at 3, got ' + savedShort.seconds)

  const still = await convertImageToStaticSticker(photoPath, outDir)
  check(still.isAnimated === false, 'static: expected a non-animated sticker')
  check(still.firstFrameLength === null, 'static: expected no first frame length')
  const webpBytes = await readFile(still.webpPath)
  check(webpBytes.length <= 480000, 'static: expected the webp under 480 KB, got ' + webpBytes.length)
  const info = parseWebpInfo(webpBytes)
  check(info !== null, 'static: expected a readable webp')
  check(info.width === 512 && info.height === 512, 'static: expected a 512x512 sticker, got ' + info.width + 'x' + info.height)
  check(info.isAnimated === false, 'static: expected the parser to agree it is not animated')
  check(info.hasAlpha === true, 'static: expected an alpha channel for the transparent padding')

  try {
    await convertImageToStaticSticker(photoPath, outDir, { maxWebpBytes: 10 })
    fail('static too-big: expected a throw')
  } catch (error) {
    check(error.code === 'too-big', 'static too-big: expected the too-big code, got ' + error.code)
  }

  const sent = []
  const replies = []
  const uploads = []
  let uploadedWebpBytes = null
  let uploadedOggBytes = null
  const client = {
    message: {
      downloadToFile: async (source, filePath) => {
        const msg = source.message ?? source
        if (msg.audioMessage) await writeFile(filePath, msg.audioMessage._bytes)
        else if (msg.imageMessage) await writeFile(filePath, photoBytes)
        else if (msg.videoMessage) await writeFile(filePath, await readFile(clipPath))
        else await writeFile(filePath, Buffer.from('not media'))
      },
      upload: async (source, options) => {
        const bytes = await readFile(source)
        uploads.push({ source, options })
        if (options.type === 'sticker') uploadedWebpBytes = bytes
        if (options.type === 'ptt') uploadedOggBytes = bytes
        return {
          url: 'https://mmg.whatsapp.net/test',
          directPath: '/test/path',
          mediaKey: new Uint8Array(32).fill(1),
          fileSha256: new Uint8Array(32).fill(2),
          fileEncSha256: new Uint8Array(32).fill(3),
          fileLength: bytes.length,
          mediaKeyTimestamp: 1700000000,
          mimetype: options.mimetype,
          firstFrameSidecar: options.firstFrameLength ? new Uint8Array([7, 7, 7]) : undefined,
          streamingSidecar: options.type === 'ptt' ? new Uint8Array([8, 8, 8]) : undefined
        }
      },
      send: async (jid, content, options) => {
        sent.push({ jid, content, options })
        return { id: 'test' }
      }
    }
  }
  const sender = '6281234567890@s.whatsapp.net'
  function makeCtx({ args, quoted, direct }) {
    const message = direct ?? {
      extendedTextMessage: {
        text: args.length > 0 ? '.as ' + args.join(' ') : '.as',
        contextInfo: { quotedMessage: quoted }
      }
    }
    return {
      client,
      event: { key: { remoteJid: sender, id: '1', fromMe: false }, message },
      args,
      chatJid: sender,
      senderJid: sender,
      isGroup: false,
      logger: { warn: () => {} },
      reply: async (text) => { replies.push(text) }
    }
  }
  const audioQuoted = { audioMessage: { mimetype: 'audio/ogg; codecs=opus', seconds: 12, _bytes: voiceBytes } }
  const shortAudioQuoted = { audioMessage: { mimetype: 'audio/mpeg', seconds: 3, _bytes: shortMp3Bytes } }
  const photoQuoted = { imageMessage: { mimetype: 'image/png', width: 240, height: 320 } }

  takeAudio(sender)
  await asPlugin.execute(makeCtx({ args: ['save'], quoted: audioQuoted }))
  check(replies.at(-1) === 'Audio saved. Reply to a photo with .as to make the audio sticker.', 'save: expected the saved reply, got ' + replies.at(-1))
  check(hasSavedAudio(sender), 'save: expected audio stored for the sender')

  sent.length = 0
  replies.length = 0
  uploads.length = 0
  await asPlugin.execute(makeCtx({ args: [], quoted: photoQuoted }))
  check(sent.length === 1, 'use: expected one send')
  check(uploads.length === 2, 'use: expected two uploads, got ' + uploads.length)
  const sticker = sent[0].content.stickerMessage
  check(sticker !== undefined, 'use: expected a raw stickerMessage proto')
  check(sticker.isAnimated === false, 'use: expected isAnimated false for a photo sticker')
  check(sticker.firstFrameLength === undefined, 'use: expected no firstFrameLength for a photo sticker')
  check(sticker.firstFrameSidecar === undefined, 'use: expected no firstFrameSidecar for a photo sticker')
  check(sticker.width === 512 && sticker.height === 512, 'use: expected 512x512 in the proto')
  check(sticker.audioMessage !== undefined, 'use: expected the nested audioMessage')
  check(sticker.audioMessage.seconds === 10, 'use: expected 10 audio seconds, got ' + sticker.audioMessage.seconds)
  check(sticker.audioMessage.ptt === true, 'use: expected ptt true in the audio')
  const uploadedInfo = parseWebpInfo(uploadedWebpBytes)
  check(uploadedInfo.isAnimated === false, 'use: expected a static webp upload')
  check(uploadedWebpBytes.length <= 480000, 'use: expected the webp upload under 480 KB')
  check(uploadedOggBytes.toString('latin1', 0, 4) === 'OggS', 'use: expected an ogg upload')
  check(replies.at(-1) === 'Audio sticker sent.', 'use: expected the confirmation reply')
  check(!hasSavedAudio(sender), 'use: expected the saved audio consumed after sending')

  sent.length = 0
  replies.length = 0
  await asPlugin.execute(makeCtx({ args: [], quoted: photoQuoted }))
  check(sent.length === 0, 'reuse: expected no send without saved audio')
  check(replies.at(-1).startsWith('No audio saved yet.'), 'reuse: expected the save-first reply, got ' + replies.at(-1))

  replies.length = 0
  await asPlugin.execute(makeCtx({ args: ['save'], quoted: audioQuoted }))
  await asPlugin.execute(makeCtx({ args: ['save'], quoted: shortAudioQuoted }))
  sent.length = 0
  replies.length = 0
  await asPlugin.execute(makeCtx({ args: [], quoted: photoQuoted }))
  check(sent[0].content.stickerMessage.audioMessage.seconds === 3, 'overwrite: expected the newer 3 second audio to win, got ' + sent[0].content.stickerMessage.audioMessage.seconds)
  check(!hasSavedAudio(sender), 'overwrite: expected the audio consumed after sending')

  replies.length = 0
  sent.length = 0
  await asPlugin.execute(makeCtx({ args: [], quoted: audioQuoted }))
  check(sent.length === 0, 'audio-direct: expected no send for bare audio')
  check(replies.at(-1) === 'To use this audio, reply to it with .as save first.', 'audio-direct: expected the save hint, got ' + replies.at(-1))

  replies.length = 0
  await asPlugin.execute(makeCtx({ args: ['save'], quoted: photoQuoted }))
  check(replies.at(-1) === 'That is not audio. Reply to a voice note or audio file with .as save.', 'save-photo: expected the not-audio reply, got ' + replies.at(-1))
  check(!hasSavedAudio(sender), 'save-photo: expected nothing saved')

  replies.length = 0
  await asPlugin.execute(makeCtx({ args: [], quoted: null }))
  check(replies.at(-1) === 'Reply to a video with .as, or save audio with .as save then reply to a photo with .as.', 'no-media: expected the usage reply, got ' + replies.at(-1))
} finally {
  await rm(dir, { recursive: true, force: true })
}

if (!process.exitCode) console.log('as-save tests passed')
