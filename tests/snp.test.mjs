#!/usr/bin/env node
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { proto } from 'zapo-js'
import snp from '../plugins/snp.js'
import { convertWasToAnimatedWebp, findBestEncode } from '../src/lottieSticker.js'
import { preservedStickerFields } from '../src/premiumSticker.js'

function fail(message) {
  console.error('FAIL: ' + message)
  process.exitCode = 1
}

function check(condition, message) {
  if (!condition) fail(message)
}

check(preservedStickerFields({ premium: 1 }, 0).premium === 0, 'fields: premium cleared')
check(preservedStickerFields({ premium: 0 }).premium === 1, 'fields: default premium 1 kept for .sp')

const encoded = proto.Message.encode({
  stickerMessage: { mimetype: 'image/webp', width: 512, height: 512, premium: 0 }
}).finish()
const decoded = proto.Message.decode(encoded)
check(!decoded.stickerMessage.premium, 'proto: premium 0 decodes absent')

const sends = []
const newsletterSends = []
const uploads = []
const replies = []
const downloads = []
let downloadError = null
let downloadBytes = Buffer.from('media')
let sendError = null

const client = {
  message: {
    downloadToFile: async (source, path) => {
      downloads.push(source)
      if (downloadError) throw downloadError
      await writeFile(path, downloadBytes)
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
globalThis.fetch = async () => ({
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
  downloadBytes = Buffer.from('media')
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
      text: '.snp',
      contextInfo: { quotedMessage }
    }
  }
}

const premiumSticker = {
  url: 'https://mmg.whatsapp.net/old',
  directPath: '/old',
  mediaKey: new Uint8Array([9]),
  mimetype: 'image/webp',
  width: 512,
  height: 512,
  isAnimated: true,
  accessibilityLabel: 'cat',
  premium: 1
}

reset()
await snp.execute(makeCtx(quoted({ stickerMessage: premiumSticker })))
check(replies.length === 0, 'plugin: premium sticker sends without reply')
check(sends.length === 1, 'plugin: one send')
check(sends[0].content.stickerMessage.premium === 0, 'plugin: premium cleared')
check(sends[0].content.stickerMessage.isAnimated === true, 'plugin: animated kept')
check(sends[0].content.stickerMessage.accessibilityLabel === 'cat', 'plugin: label kept')
check(sends[0].content.stickerMessage.url !== premiumSticker.url, 'plugin: re-uploaded media')
check(uploads.length === 1 && uploads[0].options.type === 'sticker', 'plugin: sticker upload only')

reset()
const premiumAudioSticker = {
  ...premiumSticker,
  audioMessage: {
    url: 'https://mmg.whatsapp.net/old-audio',
    directPath: '/old-audio',
    mediaKey: new Uint8Array([8]),
    mimetype: 'audio/ogg; codecs=opus',
    seconds: 5,
    ptt: true
  }
}
await snp.execute(makeCtx(quoted({ stickerMessage: premiumAudioSticker }), '120363000000000000@g.us'))
check(replies.length === 0 && sends.length === 1, 'audio: premium audio sticker resent in group')
const audioSent = sends[0].content.stickerMessage
check(audioSent.premium === 0, 'audio: premium cleared')
check(audioSent.audioMessage?.seconds === 5 && audioSent.audioMessage?.ptt === true, 'audio: fields kept')
check(audioSent.audioMessage?.url !== premiumAudioSticker.audioMessage.url, 'audio: re-uploaded')
check(uploads.length === 2 && uploads[1].options.type === 'ptt', 'audio: ptt upload')

function buildWas(animation) {
  const name = Buffer.from('animation/animation.json')
  const body = Buffer.from(JSON.stringify(animation))
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt32LE(body.length, 18)
  local.writeUInt32LE(body.length, 22)
  local.writeUInt16LE(name.length, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(20, 4)
  central.writeUInt16LE(20, 6)
  central.writeUInt32LE(body.length, 20)
  central.writeUInt32LE(body.length, 24)
  central.writeUInt16LE(name.length, 28)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(1, 8)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(central.length + name.length, 12)
  eocd.writeUInt32LE(local.length + name.length + body.length, 16)
  return Buffer.concat([local, name, body, central, name, eocd])
}

const lottieAnimation = {
  v: '5.7.4', fr: 30, ip: 0, op: 30, w: 512, h: 512,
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

reset()
downloadBytes = buildWas(lottieAnimation)
const genuinePremium = { ...premiumSticker, mimetype: 'application/was', isLottie: true, isAnimated: true, premium: undefined }
await snp.execute(makeCtx(quoted({ lottieStickerMessage: { message: { stickerMessage: genuinePremium } } })))
check(replies.length === 0 && sends.length === 1, 'genuine: lottie premium without premium field accepted')
check(!sends[0].content.lottieStickerMessage, 'genuine: lottie wrapper dropped')
const genuineSent = sends[0].content.stickerMessage
check(genuineSent.mimetype === 'image/webp', 'genuine: converted to webp')
check(genuineSent.premium === 0 && !genuineSent.isLottie, 'genuine: premium and lottie markers cleared')
check(genuineSent.isAnimated === true, 'genuine: animation preserved as animated webp')
check(uploads[0].options.mimetype === 'image/webp', 'genuine: uploaded as webp')

const ghostDir = await mkdtemp(join(tmpdir(), 'snp-ghost-'))
const ghostInput = join(ghostDir, 'in.was')
await writeFile(ghostInput, buildWas(lottieAnimation))
const ghostConverted = await convertWasToAnimatedWebp(ghostInput, ghostDir)
const ghostWebp = await readFile(ghostConverted.webpPath)
const frameFlags = []
for (let offset = 12; offset + 8 <= ghostWebp.length;) {
  const tag = ghostWebp.toString('latin1', offset, offset + 4)
  const size = ghostWebp.readUInt32LE(offset + 4)
  if (tag === 'ANMF') frameFlags.push(ghostWebp[offset + 23])
  offset += 8 + size + (size % 2)
}
check(frameFlags.length > 1, 'ghost: converted webp has multiple frames')
check(frameFlags.every((flags) => flags & 0x02), 'ghost: every frame uses no-blend compositing')
check(frameFlags.slice(0, -1).every((flags) => flags & 0x01), 'ghost: frames dispose to background, no afterimage accumulation')

reset()
await snp.execute(makeCtx(quoted({ stickerMessage: { ...premiumSticker, premium: 0 } })))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('not premium'), 'refusal: not premium once')
check(downloads.length === 0, 'refusal: not premium not downloaded')

reset()
await snp.execute(makeCtx(quoted({ stickerMessage: { ...premiumSticker, premium: undefined } })))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('not premium'), 'refusal: absent premium once')

reset()
await snp.execute(makeCtx({ conversation: '.snp' }))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('Reply to a premium sticker'), 'refusal: no reply once')

reset()
await snp.execute(makeCtx(quoted({ imageMessage: { mimetype: 'image/jpeg' } })))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('not a sticker'), 'refusal: non-sticker once')

reset()
await snp.execute(makeCtx(quoted({ viewOnceMessageV2: { message: { stickerMessage: premiumSticker } } })))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('View once'), 'refusal: view once once')

reset()
await snp.execute(makeCtx(quoted({ stickerMessage: premiumSticker }), '6281234567890@s.whatsapp.net', ['x']))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('Usage'), 'refusal: args once')

reset()
downloadError = new Error('gone')
await snp.execute(makeCtx(quoted({ stickerMessage: premiumSticker })))
check(sends.length === 0 && replies.length === 1 && replies[0].includes('Could not download'), 'refusal: download failure once')

reset()
sendError = new Error('nack')
await snp.execute(makeCtx(quoted({ stickerMessage: premiumSticker })))
check(replies.length === 1 && replies[0].includes('Could not send'), 'refusal: send failure once')

reset()
const channelPremium = {
  mimetype: 'image/webp',
  width: 512,
  height: 512,
  isAnimated: false,
  premium: 1,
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
await snp.execute(makeCtx(quoted({ stickerMessage: channelPremium }), '120363000000000000@newsletter'))
check(newsletterSends.length === 1, 'channel: one newsletter send')
const channelSent = newsletterSends[0].content
check(channelSent.type === 'sticker' && typeof channelSent.media === 'string', 'channel: sticker form with media path')
check(channelSent.premium === 0, 'channel: premium cleared')
check(fetchUrls.length === 1 && fetchUrls[0].includes('channel-sticker'), 'channel: plaintext sticker downloaded once')
check(sends.length === 0, 'channel: no chat send')

reset()
fetchUrls.length = 0
const channelPremiumAudio = {
  ...channelPremium,
  audioMessage: {
    url: 'https://mmg.whatsapp.net/channel-audio',
    directPath: '/channel-audio',
    mimetype: 'audio/ogg; codecs=opus',
    seconds: 3,
    ptt: true
  }
}
globalThis.fetch = async (url, options) => {
  fetchUrls.push(String(url))
  if (options?.method === 'POST') {
    return {
      ok: true,
      json: async () => ({ url: 'https://mmg.whatsapp.net/plain', direct_path: '/plain' })
    }
  }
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
await snp.execute(makeCtx(quoted({ stickerMessage: channelPremiumAudio }), '120363000000000000@newsletter'))
check(newsletterSends.length === 1, 'channel audio: one newsletter send')
check(newsletterSends[0].content.premium === 0, 'channel audio: premium cleared')
check(newsletterSends[0].content.audioMessage?.seconds === 3, 'channel audio: audio kept')
check(fetchUrls.some((url) => url.includes('newsletter-ptt')), 'channel audio: ptt plaintext upload')

const searchProbes = []
const searchResult = await findBestEncode(async (quality, step) => {
  searchProbes.push([quality, step])
  return Math.round((10000 + quality * quality * 60) / step)
}, 500000)
check(searchResult.step === 1, 'search: source fps kept when quality alone fits')
check(searchResult.quality === 90, 'search: highest fitting quality found, got ' + searchResult.quality)
check(searchProbes.length <= 10, 'search: binary search converges in few probes, got ' + searchProbes.length)
check(searchProbes.at(-1)[0] === searchResult.quality, 'search: final encode is the best quality')

const stepResult = await findBestEncode(async (quality, step) => Math.round((900000 + quality * 1000) / step), 500000)
check(stepResult.step === 2, 'search: frame step derived from size ratio, got ' + stepResult.step)
check(stepResult.quality === 100, 'search: full quality restored after step up')

const fullResult = await findBestEncode(async () => 1000, 500000)
check(fullResult.quality === 100 && fullResult.step === 1, 'search: small sticker keeps full quality and fps')

globalThis.fetch = realFetch

if (process.exitCode) {
  console.error('snp tests failed')
} else {
  console.log('snp tests passed')
}
