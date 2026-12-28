function jsonSafe(value) {
  return JSON.parse(JSON.stringify(value, (key, item) => {
    if (item instanceof Uint8Array) return Buffer.from(item).toString('base64')
    if (typeof item === 'bigint') return item.toString()
    return item
  }))
}

export function findContextInfo(message) {
  const seen = new Set()
  const queue = [message]
  while (queue.length) {
    const value = queue.shift()
    if (!value || typeof value !== 'object' || value instanceof Uint8Array || seen.has(value)) continue
    seen.add(value)
    const info = value.contextInfo
    if (info && typeof info === 'object' && (info.quotedMessage || typeof info.stanzaId === 'string')) {
      return info
    }
    for (const child of Object.values(value)) {
      if (child && typeof child === 'object') queue.push(child)
    }
  }
  return null
}

export function extractErm(event) {
  const message = event?.message ?? null
  const info = findContextInfo(message)
  if (info?.quotedMessage) return jsonSafe(info)
  return jsonSafe({ key: event?.key ?? null, message })
}

export function formatErmText(event) {
  return JSON.stringify(extractErm(event), null, 2)
}
