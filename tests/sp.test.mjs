#!/usr/bin/env node
import { writeFile } from 'node:fs/promises'
import { proto } from 'zapo-js'
import sp from '../plugins/sp.js'
import {
  findSticker,
  isPremiumSticker,
  preservedStickerFields,
  wrapPremiumSticker
} from '../src/premiumSticker.js'

function fail(message) {
  console.error('FAIL: ' + message)
  process.exitCode = 1
}

function check(condition, message) {
  if (!condition) fail(message)
}

check(isPremiumSticker({ premium: 1 }), 'detect: premium 1')
check(isPremiumSticker({ premium: 2 }), 'detect: premium above 1')
check(!isPremiumSticker({ premium: 0 }), 'detect: premium 0 not premium')
check(!isPremiumSticker({}), 'detect: absent premium not premium')
check(!isPremiumSticker(null), 'detect: null not premium')

const fields = preservedStickerFields({
  mimetype: 'application/was',
  width: 320,
  height: 320,
  isAnimated: true,
  isLottie: true,
  accessibilityLabel: 'wave',
  emojis: '👋',
  premium: 0
})
check(fields.premium === 1, 'fields: premium set to 1')
check(fields.mimetype === 'application/was' && fields.isLottie === true, 'fields: lottie kept')
check(fields.accessibilityLabel === 'wave' && fields.emojis === '👋', 'fields: label and emojis kept')
check(preservedStickerFields({}).width === 512, 'fields: width fallback')
check(preservedStickerFields({}).mimetype === 'image/webp', 'fields: mimetype fallback')

check(wrapPremiumSticker({ premium: 1 }, []).stickerMessage.premium === 1, 'wrap: plain unwrapped')
const wrappedLottie = wrapPremiumSticker({ premium: 1 }, ['lottieStickerMessage'])
check(wrappedLottie.lottieStickerMessage.message.stickerMessage.premium === 1, 'wrap: lottie kept')

const encoded = proto.Message.encode({
  stickerMessage: { mimetype: 'image/webp', width: 512, height: 512, premium: 1 }
}).finish()
const decoded = proto.Message.decode(encoded)
check(decoded.stickerMessage.premium === 1, 'proto: premium field 24 roundtrip')

const sends = []
const newsletterSends = []
const uploads = []
const replies = []
const downloads = []
let downloadError = null
let sendError = null

const client = {
  message: {
    downloadToFile: async (source, path) => {
      downloads.push(source)
      if (downloadError) throw downloadError
      await writeFile(path, Buffer.from('media'))
    },
    upload: async (path, options) => {
      uploads.push({ path, options })
      return {
        url: 'https://mmg.whatsapp.net/' + options.type,
        directPath: '/' + options.type,
        mediaKey: new Uint8Array([1]),
        fileSha256: new Uint8Array([2]),
        fileEncSha256: new Uint8Array([3]),
        fileLength: 5,
        mediaKeyTimestamp: 123,
        streamingSidecar: new Uint8Array([4])
      }
    },
    send: async (jid, content, options) => {
      sends.push({ jid, content, options })
      if (sendError) throw sendError
      return { id: 'SENT1' }
    }
  },
  newsletter: {
    send: async (jid, content) => {
      newsletterSends.push({ jid, content })
      if (sendError) throw sendError
      return { id: 'POST1' }
    }
  },
  lowlevel: {
    query: async () => ({
      content: [
        {
          tag: 'media_conn',
          attrs: { auth: 'auth-token' },
          content: [{ tag: 'host', attrs: { hostname: 'mmg.whatsapp.net' } }]
        }
      ]
    })
  }
}

const realFetch = globalThis.fetch
globalThis.fetch = async (url) => ({
  ok: true,
  json: async () => ({ url: 'https://mmg.whatsapp.net/plain', direct_path: '/plain' })
})

function reset() {
  sends.length = 0
  newsletterSends.length = 0
  uploads.length = 0
  replies.length = 0
  downloads.length = 0
  downloadError = null
  sendError = null
}

function makeCtx(message, chatJid = '6281234567890@s.whatsapp.net', args = []) {
  return {
    client,
    args,
    chatJid,
    isGroup: chatJid.endsWith('@g.us'),
    event: { key: { remoteJid: chatJid, id: 'CMD1' }, message },
    logger: { warn: () => {} },
    reply: async (text) => {
      replies.push(text)
    }
  }
}

function quoted(quotedMessage) {
  return {
    extendedTextMessage: {
      text: '.sp',
      contextInfo: { quotedMessage }
    }
  }
}

const plainSticker = {
  url: 'https://mmg.whatsapp.net/old',
  directPath: '/old',
  mediaKey: new Uint8Array([9]),
  mimetype: 'image/webp',
  width: 512,
  height: 512,
  isAnimated: true,
  accessibilityLabel: 'cat',
  premium: 0
}

reset()
await sp.execute(makeCtx(quoted({ stickerMessage: plainSticker })))
check(replies.length === 0, 'plugin: plain sticker sends without reply')
check(sends.length === 1, 'plugin: one send')
check(sends[0].content.stickerMessage.premium === 1, 'plugin: premium set')
check(sends[0].content.stickerMessage.isAnimated === true, 'plugin: animated kept')
check(sends[0].content.stickerMessage.accessibilityLabel === 'cat', 'plugin: label kept')
check(sends[0].content.stickerMessage.url !== plainSticker.url, 'plugin: re-uploaded media')
check(uploads.length === 1 && uploads[0].options.type === 'sticker', 'plugin: sticker upload only')

const audioSticker = {
  ...plainSticker,
  audioMessage: {
    url: 'https://mmg.whatsapp.net/old-audio',
    directPath: '/old-audio',
    mediaKey: new Uint8Array([8]),
    mimetype: 'audio/ogg; codecs=opus',
    seconds: 5,
    ptt: false
  }
}

reset()
await sp.execute(makeCtx(quoted({ audioStickerMessage: { message: { stickerMessage: audioSticker } } }), '120363000000000000@g.us'))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('cannot carry audio'), 'refusal: audioStickerMessage wrapper audio sticker once')
check(downloads.length === 0 && uploads.length === 0, 'refusal: wrapped audio sticker not downloaded or uploaded')

reset()
await sp.execute(makeCtx(quoted({ audioStickerMessage: { message: { stickerMessage: plainSticker } } })))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('cannot carry audio'), 'refusal: audio wrapper alone counts as audio sticker')

reset()
const bareAudioSticker = {
  ...plainSticker,
  audioMessage: { ...audioSticker.audioMessage, ptt: true }
}
await sp.execute(makeCtx(quoted({ stickerMessage: bareAudioSticker })))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('cannot carry audio'), 'refusal: bare .as-form audio sticker once')
check(downloads.length === 0 && uploads.length === 0, 'refusal: bare audio sticker not downloaded or uploaded')

reset()
await sp.execute(makeCtx(quoted({ associatedChildMessage: { message: { stickerMessage: bareAudioSticker } } })))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('cannot carry audio'), 'refusal: associated audio sticker once')

reset()
await sp.execute(makeCtx(quoted({ lottieStickerMessage: { message: { audioStickerMessage: { message: { stickerMessage: audioSticker } } } } })))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('cannot carry audio'), 'refusal: lottie audio sticker once')

reset()
const lottieSticker = {
  ...plainSticker,
  mimetype: 'application/was',
  isLottie: true
}
await sp.execute(makeCtx(quoted({ lottieStickerMessage: { message: { stickerMessage: lottieSticker } } })))
const lottieSent = sends[0].content.lottieStickerMessage.message.stickerMessage
check(lottieSent.premium === 1 && lottieSent.isLottie === true, 'plugin: lottie wrapper and flag kept')
check(lottieSent.mimetype === 'application/was', 'plugin: was mimetype kept')

reset()
await sp.execute(makeCtx(quoted({ stickerMessage: { ...plainSticker, premium: 1 } })))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('already premium'), 'refusal: already premium once')

reset()
await sp.execute(makeCtx({ conversation: '.sp' }))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('Reply to a sticker'), 'refusal: no reply once')

reset()
await sp.execute(makeCtx(quoted({ imageMessage: { mimetype: 'image/jpeg' } })))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('not a sticker'), 'refusal: non-sticker once')

reset()
await sp.execute(makeCtx(quoted({ viewOnceMessageV2: { message: { stickerMessage: plainSticker } } })))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('View once'), 'refusal: view once once')

reset()
await sp.execute(makeCtx(quoted({ stickerMessage: plainSticker }), '6281234567890@s.whatsapp.net', ['x']))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('Usage'), 'refusal: args once')

reset()
downloadError = new Error('gone')
await sp.execute(makeCtx(quoted({ stickerMessage: plainSticker })))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('Could not download'), 'refusal: download failure once')

reset()
sendError = new Error('nack')
await sp.execute(makeCtx(quoted({ stickerMessage: plainSticker })))
check(replies.length === 1 && replies[0].includes('Could not send'), 'refusal: send failure once')

reset()
const channelAudioSticker = {
  mimetype: 'image/webp',
  width: 512,
  height: 512,
  isAnimated: false,
  url: 'https://mmg.whatsapp.net/channel-sticker',
  directPath: '/channel-sticker',
  audioMessage: {
    url: 'https://mmg.whatsapp.net/channel-audio',
    directPath: '/channel-audio',
    mimetype: 'audio/ogg; codecs=opus',
    seconds: 3,
    ptt: true
  }
}
await sp.execute(makeCtx(quoted({ stickerMessage: channelAudioSticker }), '120363000000000000@newsletter'))
check(newsletterSends.length === 0 && sends.length === 0, 'channel refusal: audio sticker not posted')
check(replies.length === 1 && replies[0].includes('cannot carry audio'), 'channel refusal: audio sticker refused once')

reset()
const channelSticker = {
  mimetype: 'image/webp',
  width: 512,
  height: 512,
  isAnimated: false,
  url: 'https://mmg.whatsapp.net/channel-sticker',
  directPath: '/channel-sticker'
}
const fetchUrls = []
globalThis.fetch = async (url) => {
  fetchUrls.push(String(url))
  return {
    ok: true,
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('media'))
        controller.close()
      }
    })
  }
}
await sp.execute(makeCtx(quoted({ stickerMessage: channelSticker }), '120363000000000000@newsletter'))
check(newsletterSends.length === 1, 'channel: one newsletter send')
const channelSent = newsletterSends[0].content
check(channelSent.type === 'sticker' && typeof channelSent.media === 'string', 'channel: sticker form with media path')
check(channelSent.premium === 1, 'channel: premium set')
check(!('audioMessage' in channelSent), 'channel: no audio attached')
check(fetchUrls.length === 1 && fetchUrls[0].includes('channel-sticker'), 'channel: plaintext sticker downloaded once')
check(sends.length === 0, 'channel: no chat send')

globalThis.fetch = realFetch

const found = findSticker({ message: quoted({ ephemeralMessage: { message: { stickerMessage: plainSticker } } }) })
check(found.sticker === plainSticker && found.wrappers.length === 0 && found.hasAudio === false, 'find: ephemeral unwrapped, no wrapper kept, no audio')
const foundAudio = findSticker({ message: quoted({ stickerMessage: bareAudioSticker }) })
check(foundAudio.hasAudio === true, 'find: bare audioMessage detected')
const foundWrappedAudio = findSticker({ message: quoted({ audioStickerMessage: { message: { stickerMessage: plainSticker } } }) })
check(foundWrappedAudio.hasAudio === true && foundWrappedAudio.wrappers.length === 0, 'find: audio wrapper detected, not preserved')

if (process.exitCode) {
  console.error('sp tests failed')
} else {
  console.log('sp tests passed')
}
