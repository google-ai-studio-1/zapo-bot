import { unwrapMessage } from './message.js'

const albumsByChat = new Map()

function albumIdOf(event) {
  return event?.message?.messageContextInfo?.messageAssociation?.parentMessageKey?.id ??
    unwrapMessage(event?.message)?.messageContextInfo?.messageAssociation?.parentMessageKey?.id ??
    null
}

export function recordAlbumMedia(event) {
  const chatJid = event?.key?.remoteJid
  if (!chatJid || chatJid.endsWith('@newsletter')) return
  const albumId = albumIdOf(event)
  if (!albumId) return
  const content = unwrapMessage(event.message)
  const kind = content?.imageMessage ? 'photo' : content?.videoMessage ? 'video' : null
  if (!kind) return
  const message = { ...content[kind === 'photo' ? 'imageMessage' : 'videoMessage'] }
  delete message.jpegThumbnail
  const source = kind === 'photo' ? { imageMessage: message } : { videoMessage: message }
  let albums = albumsByChat.get(chatJid)
  if (!albums) {
    albums = new Map()
    albumsByChat.set(chatJid, albums)
  }
  let entries = albums.get(albumId)
  if (!entries) {
    entries = []
    albums.set(albumId, entries)
  }
  if (entries.some((entry) => entry.id === event.key.id)) return
  entries.push({ id: event.key.id, kind, message, source })
}

export function getAlbumMedia(chatJid, quotedStanzaId) {
  if (!chatJid || !quotedStanzaId) return []
  const albums = albumsByChat.get(chatJid)
  if (!albums) return []
  if (albums.has(quotedStanzaId)) return [...albums.get(quotedStanzaId)]
  for (const entries of albums.values()) {
    if (entries.some((entry) => entry.id === quotedStanzaId)) return [...entries]
  }
  return []
}

export function assignAlbumToSlots(album, slots, startSlot = 1) {
  const assigned = []
  let cursor = startSlot
  for (const media of album) {
    if (cursor > slots.length) break
    const wanted = slots[cursor - 1]
    if (wanted === 'any' || wanted === media.kind) {
      assigned.push({ slot: cursor, media })
      cursor++
    }
  }
  return { assigned, discarded: album.length - assigned.length }
}

export function attachAlbumMedia(client) {
  client.on('message', (event) => {
    try { recordAlbumMedia(event) } catch {}
  })
}
