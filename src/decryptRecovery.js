import { isBroadcastJid, isGroupJid, toUserJid, WA_MESSAGE_TAGS } from 'zapo-js'

const SIGNAL_ENC_TYPES = new Set(['skmsg', 'pkmsg', 'msg'])

function hasSignalEncChild(rawNode) {
  const content = rawNode?.content
  if (!Array.isArray(content)) return false
  return content.some((child) => child?.tag === WA_MESSAGE_TAGS.ENC && SIGNAL_ENC_TYPES.has(child?.attrs?.type))
}

export function attachDecryptRecovery(client, { logger, isOwnJid }) {
  const rebuildDoneByStanza = new Map()
  client.on('debug_unhandled_stanza', (event) => {
    void handleUndecryptableMessage(event)
  })
  client.on('message', (event) => {
    if (!event || !event.key || typeof event.key.id !== 'string') {
      return
    }
    rebuildDoneByStanza.delete(event.key.id)
  })

  async function handleUndecryptableMessage(event) {
    if (!event || event.rawNode?.tag !== WA_MESSAGE_TAGS.MESSAGE || !hasSignalEncChild(event.rawNode)) {
      return
    }
    const senderJid = resolveSenderJid(event)
    if (!senderJid || isOwnJid?.(senderJid)) {
      return
    }
    const stanzaId = event.stanzaId
    if (typeof stanzaId !== 'string' || stanzaId.length === 0) {
      return
    }
    if (rebuildDoneByStanza.get(stanzaId) === true) {
      return
    }
    if (!rebuildDoneByStanza.has(stanzaId)) {
      rebuildDoneByStanza.set(stanzaId, false)
      return
    }
    rebuildDoneByStanza.set(stanzaId, true)
    const sender = toUserJid(senderJid)
    try {
      await client.message.syncSignalSession(senderJid, { force: true })
      logger.info(`Rebuilt Signal session for ${sender} after retry resend of ${stanzaId} failed in ${event.chatJid} (${event.reason})`)
    } catch (error) {
      logger.warn(`Signal session rebuild failed for ${sender}: ${error.message}`)
    }
  }
}

function resolveSenderJid(event) {
  const participant = event.rawNode?.attrs?.participant
  if (typeof participant === 'string' && participant.length > 0) {
    return participant
  }
  const from = event.rawNode?.attrs?.from ?? event.chatJid
  if (typeof from !== 'string' || from.length === 0) {
    return null
  }
  if (isGroupJid(from) || isBroadcastJid(from)) {
    return null
  }
  return from
}
