export function extractInviteCode(text) {
  if (!text) return null
  const token = text.split(/\s+/).find((part) => part.includes('/'))
  if (token) {
    const cleaned = token.replace(/[.,;:!?)\]}'"]+$/, '')
    try {
      const url = new URL(/^https?:\/\//i.test(cleaned) ? cleaned : 'https://' + cleaned)
      let best = null
      for (const segment of url.pathname.split('/')) {
        if (/[A-Za-z]/.test(segment) && (!best || segment.length > best.length)) best = segment
      }
      if (best) return best
    } catch {}
  }
  const trimmed = text.trim()
  if (/^[A-Za-z0-9_-]+$/.test(trimmed)) return trimmed
  return null
}
