const saved = new Map()

export function saveAudio(senderJid, entry) {
  saved.set(senderJid, entry)
}

export function takeAudio(senderJid) {
  const entry = saved.get(senderJid)
  if (entry !== undefined) saved.delete(senderJid)
  return entry ?? null
}

export function hasSavedAudio(senderJid) {
  return saved.has(senderJid)
}
