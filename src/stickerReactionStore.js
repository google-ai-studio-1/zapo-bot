const MAX_SAVED_STICKERS = 20
const savedStickers = new Map()

export function saveStickerReaction(ownerKey, stickerMessage) {
  const list = savedStickers.get(ownerKey) ?? []
  if (list.length >= MAX_SAVED_STICKERS) return null
  list.push(stickerMessage)
  savedStickers.set(ownerKey, list)
  return list.length
}

export function getSavedStickerReactions(ownerKey) {
  return savedStickers.get(ownerKey) ?? []
}
