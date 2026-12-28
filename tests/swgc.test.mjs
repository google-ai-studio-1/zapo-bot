#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises'
import swgc from '../plugins/swgc.js'

function fail(message) {
  console.error('FAIL: ' + message)
  process.exitCode = 1
}

function check(condition, message) {
  if (!condition) fail(message)
}

function argb(hex) {
  return ((0xff << 24) | parseInt(hex, 16)) >>> 0
}

const sent = []
const replies = []
const uploads = []
let uploadedBytes = null
let uploadedPath = null
const jpegBytes = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00
])

function makeClient(download = jpegBytes) {
  return {
    message: {
      send: async (jid, content, options) => {
        sent.push({ jid, content, options })
        return { id: 'test' }
      },
      downloadToFile: async (source, filePath) => {
        await writeFile(filePath, download)
      },
      upload: async (source, options) => {
        uploads.push({ source, options })
        uploadedBytes = await readFile(source)
        uploadedPath = source
        return {
          url: 'https://mmg.whatsapp.net/test',
          directPath: '/test/path',
          mediaKey: new Uint8Array(32).fill(1),
          fileSha256: new Uint8Array(32).fill(2),
          fileEncSha256: new Uint8Array(32).fill(3),
          fileLength: 1234,
          mediaKeyTimestamp: 1700000000,
          mimetype: options.mimetype
        }
      }
    }
  }
}

function makeCtx({ args = [], isGroup = true, chatJid = '123-456@g.us', message = {}, download } = {}) {
  return {
    client: makeClient(download),
    event: { key: { remoteJid: chatJid, id: '1', fromMe: false }, message },
    args,
    chatJid,
    isGroup,
    logger: { warn: () => {} },
    reply: async (text) => {
      replies.push(text)
    }
  }
}

function reset() {
  sent.length = 0
  replies.length = 0
  uploads.length = 0
  uploadedBytes = null
  uploadedPath = null
}

function box(type, payload) {
  const out = Buffer.alloc(8 + payload.length)
  out.writeUInt32BE(out.length, 0)
  out.write(type, 4, 'latin1')
  payload.copy(out, 8)
  return out
}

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

await swgc.execute(makeCtx({ args: ['hello', 'group'] }))
check(sent.length === 1, 'text: expected one send')
check(sent[0].jid === '123-456@g.us', 'text: expected the group jid')
const textMsg = sent[0].content.groupStatusMessageV2?.message?.extendedTextMessage
check(textMsg?.text === 'hello group', 'text: expected the text')
check(textMsg?.textArgb === argb('FFFFFF'), 'text: expected white text color')
check(textMsg?.backgroundArgb === argb('128C7E'), 'text: expected the default background')
check(textMsg?.font === 0, 'text: expected the default font')
check(textMsg?.contextInfo?.isGroupStatus === true, 'text: expected isGroupStatus')
check(replies.at(-1) === 'Group status posted.', 'text: expected the confirmation reply')

reset()
await swgc.execute(makeCtx({ args: ['hello', '--bg', '#FF0000', '--font', 'bold', '--color', 'black'] }))
const styled = sent[0].content.groupStatusMessageV2?.message?.extendedTextMessage
check(styled?.backgroundArgb === argb('FF0000'), 'flags: expected the red background')
check(styled?.font === 6, 'flags: expected the bold font')
check(styled?.textArgb === argb('000000'), 'flags: expected the black text color')
check(styled?.text === 'hello', 'flags: expected the flags stripped from the text')

reset()
await swgc.execute(makeCtx({ args: ['hi', '--bg', 'blue'] }))
check(sent[0].content.groupStatusMessageV2.message.extendedTextMessage.backgroundArgb === argb('1E88E5'), 'named color: expected blue')

reset()
await swgc.execute(makeCtx({ args: ['hi', '--bg', 'notacolor'] }))
check(sent.length === 0, 'bad color: expected no send')
check(replies.at(-1).startsWith('Unknown color:'), 'bad color: expected the color error')

reset()
await swgc.execute(makeCtx({ args: ['hi', '--font', 'nope'] }))
check(sent.length === 0, 'bad font: expected no send')
check(replies.at(-1).startsWith('Unknown font:'), 'bad font: expected the font error')

reset()
await swgc.execute(makeCtx({ args: ['hi', '--nope', 'x'] }))
check(sent.length === 0, 'bad option: expected no send')
check(replies.at(-1).startsWith('Unknown option:'), 'bad option: expected the option error')

reset()
const quotedImage = {
  extendedTextMessage: {
    text: '.swgc nice pic',
    contextInfo: {
      quotedMessage: {
        imageMessage: {
          width: 800,
          height: 600,
          jpegThumbnail: new Uint8Array([9, 9, 9]),
          mimetype: 'image/jpeg'
        }
      }
    }
  }
}
await swgc.execute(makeCtx({ args: ['nice', 'pic'], message: quotedImage }))
check(uploads.length === 1, 'image: expected one upload')
check(uploads[0].options.type === 'image', 'image: expected the image upload type')
check(uploads[0].options.mimetype === 'image/jpeg', 'image: expected the detected mimetype')
const imageMsg = sent[0].content.groupStatusMessageV2?.message?.imageMessage
check(imageMsg?.url === 'https://mmg.whatsapp.net/test', 'image: expected the upload url')
check(imageMsg?.directPath === '/test/path', 'image: expected the direct path')
check(imageMsg?.width === 800 && imageMsg?.height === 600, 'image: expected the copied dimensions')
check(imageMsg?.caption === 'nice pic', 'image: expected the caption')
check(imageMsg?.jpegThumbnail?.length === 3, 'image: expected the copied thumbnail')
check(imageMsg?.contextInfo?.isGroupStatus === true, 'image: expected isGroupStatus')
check(replies.at(-1) === 'Group status posted.', 'image: expected the confirmation reply')

reset()
const quotedAudio = {
  extendedTextMessage: {
    text: '.swgc',
    contextInfo: {
      quotedMessage: {
        audioMessage: { ptt: true, seconds: 7, waveform: new Uint8Array([1, 2, 3]) }
      }
    }
  }
}
await swgc.execute(makeCtx({ args: [], message: quotedAudio }))
check(uploads.length === 1, 'audio: expected one upload')
check(uploads[0].options.type === 'ptt', 'audio: expected the ptt upload type')
const audioMsg = sent[0].content.groupStatusMessageV2?.message?.audioMessage
check(audioMsg?.ptt === true, 'audio: expected ptt true')
check(audioMsg?.seconds === 7, 'audio: expected the copied seconds')
check(audioMsg?.waveform?.length === 3, 'audio: expected the copied waveform')
check(audioMsg?.backgroundArgb === argb('128C7E'), 'audio: expected the default background')
check(audioMsg?.contextInfo?.isGroupStatus === true, 'audio: expected isGroupStatus')

reset()
await swgc.execute(makeCtx({ args: ['hi'], isGroup: false, chatJid: '6281234567890@s.whatsapp.net' }))
check(sent.length === 0, 'non-group: expected no send')
check(replies.at(-1) === 'This command only works inside a group.', 'non-group: expected the group-only reply')

reset()
await swgc.execute(makeCtx({ args: [] }))
check(sent.length === 0, 'empty: expected no send')
check(replies.at(-1).startsWith('Usage: .swgc'), 'empty: expected the usage reply')

reset()
const quotedText = {
  extendedTextMessage: {
    text: '.swgc',
    contextInfo: { quotedMessage: { conversation: 'just text' } }
  }
}
await swgc.execute(makeCtx({ args: [], message: quotedText }))
check(sent.length === 0, 'quoted text: expected no send')
check(replies.at(-1).startsWith('Reply to an image'), 'quoted text: expected the media-only reply')

function stcoBox(offsets) {
  const payload = Buffer.alloc(8 + offsets.length * 4)
  payload.writeUInt32BE(0, 0)
  payload.writeUInt32BE(offsets.length, 4)
  offsets.forEach((value, i) => payload.writeUInt32BE(value, 8 + i * 4))
  return box('stco', payload)
}

function moovBox() {
  return box('moov', box('trak', box('mdia', box('minf', box('stbl', stcoBox([32, 80]))))))
}

function ftypBox() {
  return box('ftyp', Buffer.concat([
    Buffer.from('isom', 'latin1'),
    Buffer.from([0, 0, 0, 0]),
    Buffer.from('isomiso2avc1mp41', 'latin1')
  ]))
}

const mdatPayload = Buffer.alloc(100, 0xab)
const mdat = box('mdat', mdatPayload)
const moov = moovBox()
const slowStartVideo = Buffer.concat([ftypBox(), mdat, moov])
const fastStartVideo = Buffer.concat([ftypBox(), moov, mdat])

function quotedVideoMessage() {
  return {
    extendedTextMessage: {
      text: '.swgc my clip',
      contextInfo: {
        quotedMessage: {
          videoMessage: {
            width: 720,
            height: 1280,
            seconds: 14,
            gifPlayback: false,
            jpegThumbnail: new Uint8Array([9, 9, 9]),
            mimetype: 'video/mp4'
          }
        }
      }
    }
  }
}

reset()
await swgc.execute(makeCtx({ args: ['my', 'clip'], message: quotedVideoMessage(), download: slowStartVideo }))
check(uploads.length === 1, 'video: expected one upload')
check(uploads[0].options.type === 'video', 'video: expected the video upload type')
check(uploads[0].options.mimetype === 'video/mp4', 'video: expected the detected mimetype')
check(uploadedBytes.equals(slowStartVideo), 'video: expected the original bytes when ffmpeg cannot remux the fixture')
const videoMsg = sent[0].content.groupStatusMessageV2?.message?.videoMessage
check(videoMsg?.width === 720 && videoMsg?.height === 1280, 'video: expected the copied dimensions')
check(videoMsg?.seconds === 14, 'video: expected the copied seconds')
check(videoMsg?.caption === 'my clip', 'video: expected the caption')
check(videoMsg?.jpegThumbnail?.length === 3, 'video: expected the copied thumbnail')
check(videoMsg?.contextInfo?.isGroupStatus === true, 'video: expected isGroupStatus')
check(replies.at(-1) === 'Group status posted.', 'video: expected the confirmation reply')

reset()
await swgc.execute(makeCtx({ args: ['my', 'clip'], message: quotedVideoMessage(), download: fastStartVideo }))
check(uploads.length === 1, 'already faststart video: expected one upload')
check(uploadedPath.endsWith('input'), 'already faststart video: expected the original file uploaded when remux fails')
check(uploadedBytes.equals(fastStartVideo), 'already faststart video: expected the original bytes untouched')

reset()
await swgc.execute(makeCtx({ args: ['halo', 'semua', '--customlist', 'Keluarga', '🏠'] }))
const customText = sent[0].content.groupStatusMessageV2?.message?.extendedTextMessage
check(customText?.text === 'halo semua', 'customlist text: expected the text without the flag')
check(customText?.contextInfo?.isGroupStatus === true, 'customlist text: expected isGroupStatus')
check(customText?.contextInfo?.statusAudienceMetadata?.audienceType === 2, 'customlist text: expected CUSTOM_LIST audienceType')
check(customText?.contextInfo?.statusAudienceMetadata?.listName === 'Keluarga', 'customlist text: expected the list name')
check(customText?.contextInfo?.statusAudienceMetadata?.listEmoji === '🏠', 'customlist text: expected the list emoji')
check(sent[0].options?.customNodes?.length === 1, 'customlist text: expected one meta node')
check(sent[0].options?.customNodes?.[0]?.tag === 'meta', 'customlist text: expected the meta node')
check(sent[0].options?.customNodes?.[0]?.attrs?.is_group_status === 'true', 'customlist text: expected is_group_status')
check(sent[0].options?.customNodes?.[0]?.attrs?.status_setting === undefined, 'customlist text: status_setting on a group stanza is nacked 479, it belongs to personal status only')

reset()
await swgc.execute(makeCtx({ args: ['nice', 'pic', '--customlist', 'Keluarga', '🏠'], message: quotedImage }))
const customImage = sent[0].content.groupStatusMessageV2?.message?.imageMessage
check(customImage?.contextInfo?.statusAudienceMetadata?.listName === 'Keluarga', 'customlist image: expected the list name')
check(sent[0].options?.customNodes?.[0]?.attrs?.is_group_status === 'true', 'customlist image: expected is_group_status')
check(sent[0].options?.customNodes?.[0]?.attrs?.status_setting === undefined, 'customlist image: expected no status_setting')

reset()
await swgc.execute(makeCtx({ args: ['hi', '--customlist', 'Keluarga'] }))
check(sent.length === 0, 'customlist missing emoji: expected no send')
check(replies.at(-1).startsWith('Usage: --customlist'), 'customlist missing emoji: expected the usage error')

reset()
await swgc.execute(makeCtx({ args: ['hi', '--customlist', 'Keluarga', 'abc'] }))
check(sent.length === 0, 'customlist bad emoji: expected no send')
check(replies.at(-1).startsWith('Custom list emoji must be exactly one emoji'), 'customlist bad emoji: expected the emoji error')

reset()
await swgc.execute(makeCtx({ args: ['hi', '--customlist', 'Keluarga', '🏠🏠'] }))
check(sent.length === 0, 'customlist two emojis: expected no send')

if (!process.exitCode) console.log('swgc tests passed')
