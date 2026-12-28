#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises'
import msp from '../plugins/msp.js'
import { validateLottieAnimation } from '../src/lottieSticker.js'

function fail(message) {
  console.error('FAIL: ' + message)
  process.exitCode = 1
}

function check(condition, message) {
  if (!condition) fail(message)
}

const animation = {
  v: '5.7.4', fr: 30, ip: 0, op: 30, w: 512, h: 512, assets: [],
  layers: [{
    ty: 4, nm: 'dot',
    ks: {
      o: { a: 0, k: 100 }, r: { a: 0, k: 0 },
      p: { a: 1, k: [{ t: 0, s: [100, 256, 0], e: [412, 256, 0] }, { t: 30, s: [412, 256, 0] }] },
      a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] }
    },
    shapes: [{ ty: 'gr', it: [
      { ty: 'el', p: { a: 0, k: [0, 0] }, s: { a: 0, k: [200, 200] } },
      { ty: 'fl', c: { a: 0, k: [1, 0, 0, 1] }, o: { a: 0, k: 100 } },
      { ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } }
    ] }],
    ip: 0, op: 30
  }]
}


for (const [bad, label] of [
  [{}, 'empty object'],
  [{ ...animation, v: undefined }, 'missing v'],
  [{ ...animation, fr: 0 }, 'zero fr'],
  [{ ...animation, op: 0 }, 'op not after ip'],
  [{ ...animation, layers: [] }, 'no layers'],
  [{ ...animation, layers: [{}] }, 'layer without ty'],
  [{ ...animation, op: 601 }, 'over 10 seconds'],
  [{ ...animation, fr: 200, op: 200 }, 'frame faster than 8 ms'],
  [{ ...animation, assets: [{ id: 'x', p: 'image.png', u: '' }] }, 'external asset']
]) {
  let refused = false
  try {
    validateLottieAnimation(bad)
  } catch {
    refused = true
  }
  check(refused, 'validate: refuses ' + label)
}
check(validateLottieAnimation(animation) === animation, 'validate: accepts genuine shape')
check(
  validateLottieAnimation({ ...animation, assets: [{ id: 'x', p: 'data:image/png;base64,AA==', e: 1 }] }),
  'validate: embedded data-uri asset accepted'
)

const sends = []
const newsletterSends = []
const uploads = []
const replies = []
let downloadBytes = Buffer.from(JSON.stringify(animation))
let viewerRole = 'ADMIN'

const client = {
  message: {
    downloadToFile: async (source, path) => {
      await writeFile(path, downloadBytes)
    },
    upload: async (path, options) => {
      uploads.push({ path, options, bytes: await readFile(path) })
      return {
        url: 'https://mmg.whatsapp.net/sticker',
        directPath: '/sticker',
        mediaKey: new Uint8Array([1]),
        fileSha256: new Uint8Array([2]),
        fileEncSha256: new Uint8Array([3]),
        fileLength: 100,
        mediaKeyTimestamp: 123
      }
    },
    send: async (jid, content) => {
      sends.push({ jid, content })
      return { id: 'SENT1' }
    }
  },
  newsletter: {
    fetch: async () => ({ viewerRole, name: 'My Channel' }),
    send: async (jid, content) => {
      newsletterSends.push({ jid, content, bytes: content.media ? await readFile(content.media) : null })
      return { id: 'POST1' }
    }
  },
  lowlevel: {
    query: async () => ({
      content: [{
        tag: 'media_conn',
        attrs: { auth: 'auth-token' },
        content: [{ tag: 'host', attrs: { hostname: 'mmg.whatsapp.net' } }]
      }]
    })
  }
}

function reset() {
  sends.length = 0
  newsletterSends.length = 0
  uploads.length = 0
  replies.length = 0
  downloadBytes = Buffer.from(JSON.stringify(animation))
  viewerRole = 'ADMIN'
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

function quotedDoc(document = { mimetype: 'application/json', fileName: 'anim.json' }) {
  return {
    extendedTextMessage: {
      text: '.msp',
      contextInfo: { quotedMessage: { documentMessage: document } }
    }
  }
}

reset()
await msp.execute(makeCtx(quotedDoc()))
check(replies.length === 0 && sends.length === 1, 'chat: one sticker send, no reply')
const chatSticker = sends[0].content.stickerMessage
check(Boolean(chatSticker) && !sends[0].content.lottieStickerMessage, 'chat: plain stickerMessage, no lottie wrapper')
check(chatSticker.mimetype === 'image/webp' && chatSticker.premium === 1 && !chatSticker.isLottie, 'chat: webp premium fields')
check(chatSticker.isAnimated === true && chatSticker.width === 512 && chatSticker.height === 512, 'chat: animated 512 fields')
check(uploads.length === 1 && uploads[0].options.type === 'sticker' && uploads[0].options.mimetype === 'image/webp', 'chat: sticker upload')
check(uploads[0].bytes.toString('latin1', 0, 4) === 'RIFF' && uploads[0].bytes.toString('latin1', 8, 12) === 'WEBP', 'chat: uploaded bytes are WebP')
check(uploads[0].bytes.length <= 500000, 'chat: webp within verified 500 KB limit')

reset()
await msp.execute(makeCtx(quotedDoc(), '120363000000000000@g.us'))
check(sends.length === 1 && sends[0].jid === '120363000000000000@g.us', 'group: sends to group')

reset()
await msp.execute(makeCtx(quotedDoc(), '6281234567890@s.whatsapp.net', ['120363111111111111@newsletter']))
check(newsletterSends.length === 1 && newsletterSends[0].jid === '120363111111111111@newsletter', 'channel target: posts to channel')
const channelSticker = newsletterSends[0].content
check(channelSticker.type === 'sticker' && Boolean(channelSticker.media), 'channel target: typed sticker send')
check(channelSticker.mimetype === 'image/webp' && channelSticker.premium === 1 && !channelSticker.isLottie, 'channel target: webp premium fields')
check(newsletterSends[0].bytes.toString('latin1', 8, 12) === 'WEBP', 'channel target: media bytes are WebP')
check(replies.length === 1 && replies[0].includes('My Channel'), 'channel target: confirmation reply')
check(sends.length === 0, 'channel target: no chat send')

reset()
viewerRole = 'SUBSCRIBER'
await msp.execute(makeCtx(quotedDoc(), '6281234567890@s.whatsapp.net', ['120363111111111111@newsletter']))
check(newsletterSends.length === 0 && replies.length === 1 && replies[0].includes('not an admin'), 'channel target: non-admin refused')

reset()
await msp.execute(makeCtx(quotedDoc(), '120363000000000000@newsletter'))
check(newsletterSends.length === 0 && replies.length === 1 && replies[0].includes('.msp <channel JID>'), 'channel: clean refusal explaining JID form')

reset()
downloadBytes = Buffer.from('not json')
await msp.execute(makeCtx(quotedDoc()))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('not valid JSON'), 'refusal: invalid JSON')

reset()
downloadBytes = Buffer.from(JSON.stringify({ hello: 'world' }))
await msp.execute(makeCtx(quotedDoc()))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('not a usable Lottie sticker'), 'refusal: JSON not Lottie')

reset()
await msp.execute(makeCtx(quotedDoc({ mimetype: 'text/plain', fileName: 'notes.txt' })))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('not JSON'), 'refusal: non-json document')

reset()
await msp.execute(makeCtx({ conversation: '.msp' }))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('Reply to a Lottie'), 'refusal: no document')

reset()
await msp.execute(makeCtx(quotedDoc(), '6281234567890@s.whatsapp.net', ['6281234567890']))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('Usage'), 'refusal: non-channel arg')

reset()
await msp.execute(makeCtx(quotedDoc(), '6281234567890@s.whatsapp.net', ['--disablepremium']))
check(sends.length === 1 && sends[0].content.stickerMessage.premium === 0, 'disablepremium: chat sticker non-premium')
check(replies.length === 0, 'disablepremium: no reply in chat')

reset()
await msp.execute(makeCtx(quotedDoc(), '120363000000000000@g.us', ['--disablepremium']))
check(sends.length === 1 && sends[0].content.stickerMessage.premium === 0, 'disablepremium: group sticker non-premium')

reset()
await msp.execute(makeCtx(quotedDoc(), '6281234567890@s.whatsapp.net', ['--disablepremium', '120363111111111111@newsletter']))
check(newsletterSends.length === 1 && newsletterSends[0].content.premium === 0, 'disablepremium before channel JID: non-premium post')
check(replies.length === 1 && replies[0].startsWith('Sticker sent to'), 'disablepremium channel: plain confirmation')

reset()
await msp.execute(makeCtx(quotedDoc(), '6281234567890@s.whatsapp.net', ['120363111111111111@newsletter', '--disablepremium']))
check(newsletterSends.length === 1 && newsletterSends[0].content.premium === 0, 'disablepremium after channel JID: non-premium post')

reset()
await msp.execute(makeCtx(quotedDoc(), '6281234567890@s.whatsapp.net', ['--bogus']))
check(sends.length === 0 && newsletterSends.length === 0 && replies.length === 1 && replies[0].includes('Usage'), 'refusal: unknown flag')

reset()
await msp.execute(makeCtx(quotedDoc(), '6281234567890@s.whatsapp.net', ['--disablepremium', '--bogus']))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('Usage'), 'refusal: unknown arg beside flag')

reset()
await msp.execute(makeCtx(quotedDoc(), '6281234567890@s.whatsapp.net', ['120363111111111111@newsletter', '120363222222222222@newsletter']))
check(newsletterSends.length === 0 && replies.length === 1 && replies[0].includes('Usage'), 'refusal: two channel JIDs')


if (process.exitCode) {
  console.error('msp tests failed')
} else {
  console.log('msp tests passed')
}
