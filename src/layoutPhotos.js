import { isGroupJid } from 'zapo-js'
import { TEMPLATES } from './layoutCollage.js'
import { unwrapMessage } from './message.js'

const MAX_LAYOUT = Math.max(...TEMPLATES.map((template) => template.cells.length))

const recentByChat = new Map()

function albumIdOf(event) {
  return event?.message?.messageContextInfo?.messageAssociation?.parentMessageKey?.id ??
    unwrapMessage(event?.message)?.messageContextInfo?.messageAssociation?.parentMessageKey?.id ??
    null
}

export function recordLayoutPhoto(event) {
  const raw = event?.message
  if (!raw) return
  const chatJid = event.key?.remoteJid
  const isGroup = typeof chatJid === 'string' && isGroupJid(chatJid)
  const candidate = raw.imageMessage || raw.videoMessage || raw.albumMessage ||
    raw.associatedChildMessage || raw.groupStatusMessageV2 || raw.groupStatusMessage ||
    raw.messageContextInfo?.messageAssociation
  if (!isGroup || !candidate) return
  if (raw.groupStatusMessageV2 || raw.groupStatusMessage) return
  const content = unwrapMessage(raw)
  if (!content?.imageMessage) return
  const entries = recentByChat.get(chatJid) ?? []
  entries.push({ event, content, albumId: albumIdOf(event) })
  recentByChat.set(chatJid, entries)
}

export function takeLayoutPhotos(chatJid, quotedStanzaId) {
  const entries = recentByChat.get(chatJid) ?? []
  if (entries.length === 0) return []
  let picked = entries
  if (quotedStanzaId) {
    const target = entries.find((entry) => entry.event.key?.id === quotedStanzaId)
    if (target) {
      if (target.albumId) picked = entries.filter((entry) => entry.albumId === target.albumId)
    } else {
      picked = entries.filter((entry) => entry.albumId === quotedStanzaId)
      if (picked.length === 0) return []
    }
  }
  const chosen = picked.slice(0, MAX_LAYOUT)
  const chosenSet = new Set(chosen)
  const rest = entries.filter((entry) => !chosenSet.has(entry))
  if (rest.length === 0) recentByChat.delete(chatJid)
  else recentByChat.set(chatJid, rest)
  return chosen
}

export function attachLayoutPhotos(client) {
  client.on('message', (event) => {
    try { recordLayoutPhoto(event) } catch {}
  })
}
