import { extractRawQuotedMessage } from './message.js'

const WRAPPERS = [
  'ephemeralMessage',
  'groupMentionedMessage',
  'botInvokeMessage',
  'deviceSentMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
  'groupStatusMessage',
  'groupStatusMessageV2',
  'botForwardedMessage',
  'lottieStickerMessage',
  'audioStickerMessage',
  'associatedChildMessage'
]

const VIEW_ONCE_WRAPPERS = new Set([
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension'
])

const PRESERVED_WRAPPERS = new Set(['lottieStickerMessage'])

export function isPremiumSticker(sticker) {
  return Number(sticker?.premium) > 0
}

export function isLottieSticker(sticker, wrappers = []) {
  return Boolean(
    sticker?.isLottie ||
    sticker?.mimetype === 'application/was' ||
    wrappers.includes('lottieStickerMessage')
  )
}

export function findSticker(event) {
  const quoted = extractRawQuotedMessage(event?.message)
  if (!quoted) return null
  let message = quoted
  const wrappers = []
  let viewOnce = false
  let hasAudio = false
  let audio = null
  for (;;) {
    if (!message || typeof message !== 'object') return null
    if (message.audioMessage) { hasAudio = true; audio = message.audioMessage }
    let inner = null
    for (const key of WRAPPERS) {
      if (message[key]?.message) {
        if (VIEW_ONCE_WRAPPERS.has(key)) viewOnce = true
        if (key === 'audioStickerMessage') hasAudio = true
        if (PRESERVED_WRAPPERS.has(key)) wrappers.push(key)
        inner = message[key].message
        break
      }
    }
    if (!inner) break
    message = inner
  }
  if (!message.stickerMessage) return { sticker: null, source: message, wrappers, viewOnce, hasAudio, audio }
  if (message.stickerMessage.audioMessage) { hasAudio = true; audio = message.stickerMessage.audioMessage }
  return { sticker: message.stickerMessage, source: message, wrappers, viewOnce, hasAudio, audio }
}

export function preservedStickerFields(sticker, premium = 1) {
  const fields = {
    mimetype: sticker.mimetype || 'image/webp',
    width: sticker.width || 512,
    height: sticker.height || 512,
    premium
  }
  for (const key of [
    'isAnimated',
    'isAvatar',
    'isAiSticker',
    'isLottie',
    'accessibilityLabel',
    'emojis',
    'firstFrameLength',
    'pngThumbnail'
  ]) {
    if (sticker[key] !== undefined && sticker[key] !== null) fields[key] = sticker[key]
  }
  return fields
}

export function wrapPremiumSticker(stickerMessage, wrappers) {
  let message = { stickerMessage }
  for (let index = wrappers.length - 1; index >= 0; index -= 1) {
    message = { [wrappers[index]]: { message } }
  }
  return message
}
