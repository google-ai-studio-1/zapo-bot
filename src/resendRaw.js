import { getContentType, proto } from 'zapo-js'
import { extractText } from './message.js'
import { findContextInfo } from './rawMessage.js'

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array)
}

function reviveBytes(value) {
  if (Array.isArray(value)) return value.map(reviveBytes)
  if (!isPlainObject(value)) return value
  if (value.type === 'Buffer' && Array.isArray(value.data)) return Uint8Array.from(value.data)
  const out = {}
  for (const [key, item] of Object.entries(value)) out[key] = reviveBytes(item)
  return out
}

export function protoFromParsed(value) {
  if (!isPlainObject(value)) return null
  if (isPlainObject(value.quotedMessage)) return protoFromParsed(value.quotedMessage)
  if (isPlainObject(value.message)) return protoFromParsed(value.message)
  if (getContentType(value)) return value
  return null
}

export function isSendableProto(message) {
  if (!isPlainObject(message) || !getContentType(message)) return false
  try {
    return proto.Message.encode(message).finish().length > 0
  } catch {
    return false
  }
}

function parseJsonProto(text) {
  const parsed = JSON.parse(text)
  return protoFromParsed(parsed)
}

export function resolveResendProto(event) {
  const commandText = extractText(event?.message)
  if (typeof commandText === 'string') {
    const rest = commandText.trim().replace(/^\.rrm\b/i, '').trim()
    if (rest.length > 0) {
      if (!rest.startsWith('{')) return { error: 'invalid' }
      let parsedProto
      try {
        parsedProto = parseJsonProto(rest)
      } catch {
        return { error: 'invalid' }
      }
      if (!parsedProto) return { error: 'invalid' }
      return { message: reviveBytes(parsedProto) }
    }
  }
  const quoted = findContextInfo(event?.message)?.quotedMessage
  if (!quoted) return { error: 'usage' }
  const quotedText = extractText(quoted)
  if (typeof quotedText === 'string' && quotedText.trim().startsWith('{')) {
    try {
      const parsedProto = parseJsonProto(quotedText.trim())
      if (parsedProto) return { message: reviveBytes(parsedProto) }
      return { error: 'invalid' }
    } catch {
      return { message: structuredClone(quoted) }
    }
  }
  return { message: structuredClone(quoted) }
}
