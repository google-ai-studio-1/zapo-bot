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

export function unwrapMessage(message) {
  let msg = message
  for (;;) {
    if (!msg || typeof msg !== 'object') return msg
    let inner = null
    for (const key of WRAPPERS) {
      if (msg[key]?.message) {
        inner = msg[key].message
        break
      }
    }
    if (!inner) return msg
    msg = inner
  }
}

export function extractRichResponseText(message) {
  const submessages = message?.richResponseMessage?.submessages
  if (!Array.isArray(submessages)) return undefined
  let text = ''
  for (const submessage of submessages) {
    if (typeof submessage?.messageText === 'string') text += submessage.messageText
  }
  return text || undefined
}

export function extractText(message) {
  const unwrapped = unwrapMessage(message)
  if (!unwrapped) return undefined
  return (
    unwrapped.conversation ??
    unwrapped.extendedTextMessage?.text ??
    extractRichResponseText(unwrapped) ??
    unwrapped.imageMessage?.caption ??
    unwrapped.videoMessage?.caption ??
    unwrapped.audioMessage?.caption ??
    unwrapped.documentMessage?.caption ??
    undefined
  )
}

export function extractRawQuotedMessage(message) {
  const unwrapped = unwrapMessage(message)
  if (!unwrapped) return null
  return (
    unwrapped.extendedTextMessage?.contextInfo?.quotedMessage ??
    unwrapped.imageMessage?.contextInfo?.quotedMessage ??
    unwrapped.videoMessage?.contextInfo?.quotedMessage ??
    unwrapped.audioMessage?.contextInfo?.quotedMessage ??
    unwrapped.documentMessage?.contextInfo?.quotedMessage ??
    null
  )
}

export function extractQuotedMessage(message) {
  const quoted = extractRawQuotedMessage(message)
  return quoted ? unwrapMessage(quoted) : null
}

export function extractMentionedJids(message) {
  return message?.extendedTextMessage?.contextInfo?.mentionedJid ?? []
}

export function extractListSelection(message) {
  return message?.listResponseMessage?.singleSelectReply?.selectedRowId ?? null
}

export function resolveSenderJid(event, ownerJid) {
  if (event.key.fromMe) return ownerJid
  if (event.key.isGroup) return event.key.participant
  return event.key.remoteJid
}

export function resolveSenderJids(event, ownerJid) {
  if (event.key.fromMe) {
    const owners = Array.isArray(ownerJid) ? ownerJid : [ownerJid]
    return [...new Set(owners.filter((jid) => typeof jid === 'string' && jid.length > 0))]
  }
  const primary = event.key.isGroup ? event.key.participant : event.key.remoteJid
  const alt = event.key.isGroup ? event.key.participantAlt : event.key.remoteJidAlt
  const jids = []
  for (const jid of [primary, alt]) {
    if (typeof jid === 'string' && jid.length > 0 && !jids.includes(jid)) jids.push(jid)
  }
  return jids
}
