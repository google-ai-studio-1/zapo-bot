import { randomUUID, randomInt } from 'node:crypto'

const ENTRY_ORIGIN = 'https://sharetext.io'

function pick(bundle, pattern, label) {
  const match = bundle.match(pattern)
  if (!match) throw new Error(`sharetext discovery failed: ${label} not found in live bundle`)
  return match[1]
}

export async function discoverShareText(fetchImpl = fetch) {
  const page = await fetchImpl(`${ENTRY_ORIGIN}/`)
  if (!page.ok) throw new Error(`sharetext page fetch failed with status ${page.status}`)
  const html = await page.text()
  const chunkPaths = [...new Set([...html.matchAll(/\/_next\/static\/chunks\/[^"']+\.js/g)].map((m) => m[0]))]
  if (!chunkPaths.length) throw new Error('sharetext discovery failed: no script chunks in live page')
  const chunks = await Promise.all(
    chunkPaths.map(async (path) => {
      const response = await fetchImpl(`${ENTRY_ORIGIN}${path}`)
      return response.ok ? response.text() : ''
    })
  )
  const bundle = chunks.join('\n')
  const apiOrigin = pick(bundle, /"(https:\/\/[^"]+)","NEXT_PUBLIC_CONVEX_URL"/, 'convex url')
  const createPath = pick(bundle, /\.(shares\.createShare)\b/, 'createShare').replace('.', ':')
  const deletePath = pick(bundle, /\.(shares\.deleteShare)\b/, 'deleteShare').replace('.', ':')
  const titlePath = pick(bundle, /\.(shares\.updateShareTitle)\b/, 'updateShareTitle').replace('.', ':')
  const expiryRegion = bundle.slice(bundle.indexOf('id:"expiry-select"'))
  const expiry = []
  for (const match of expiryRegion.matchAll(/value:"(24h|1w|1M|3M|1Y|never|burn)",(?:className:[^,]+,)?children:(?:"([^"]+)"|\(0,[^)]+\)\("span",\{[^}]*children:\["([^"]+)")/g)) {
    if (!expiry.some((option) => option.value === match[1])) {
      expiry.push({ value: match[1], label: match[2] ?? match[3] })
    }
    if (expiry.length >= 7) break
  }
  if (!expiry.length) throw new Error('sharetext discovery failed: expiry options not found in live bundle')
  if (bundle.includes('burnAfterReading') && !expiry.some((option) => option.value === 'burn')) {
    expiry.push({ value: 'burn', label: 'Burn after reading' })
  }
  const languages = [...bundle.matchAll(/\{value:"([a-z+#]+)",label:"([^"]+)"\}/g)].map((m) => ({
    value: m[1],
    label: m[2]
  }))
  return { origin: ENTRY_ORIGIN, apiOrigin, createPath, deletePath, titlePath, expiry, languages }
}

async function callConvex(config, kind, path, args, fetchImpl) {
  const response = await fetchImpl(`${config.apiOrigin}/api/${kind}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path, args, format: 'json' })
  })
  const body = await response.json().catch(() => null)
  if (!body) throw new Error(`sharetext ${path} returned status ${response.status} with no JSON body`)
  if (body.status === 'error') {
    const error = new Error(body.errorData?.message ?? body.errorMessage ?? `sharetext ${path} failed`)
    error.action = body.errorData?.action
    throw error
  }
  return body.value
}

function randomFrom(charset, length) {
  let out = ''
  for (let i = 0; i < length; i++) out += charset[randomInt(charset.length)]
  return out
}

export async function createShare(config, { text, expiry, language, password, customSlug }, fetchImpl = fetch) {
  const deleteKey = randomFrom('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 32)
  const args = {
    slug: customSlug ?? randomFrom('abcdefghijklmnopqrstuvwxyz0123456789', 8),
    text: text.trim(),
    expiry: expiry === 'burn' ? 'never' : expiry,
    deleteKey,
    claimKey: randomUUID()
  }
  if (password) args.password = password
  if (customSlug) args.customSlug = true
  if (expiry === 'burn') args.burnAfterReading = true
  if (language) args.shareOptions = JSON.stringify({ syntaxHighlight: true, language })
  const value = await callConvex(config, 'mutation', config.createPath, args, fetchImpl)
  return { slug: value.slug, expiresAt: value.expiresAt, deleteKey, url: `${config.origin}/${value.slug}` }
}

export async function deleteShare(config, slug, deleteKey, fetchImpl = fetch) {
  return callConvex(config, 'mutation', config.deletePath, { slug, deleteKey }, fetchImpl)
}

export async function setShareTitle(config, slug, title, fetchImpl = fetch) {
  return callConvex(config, 'mutation', config.titlePath, { slug, title }, fetchImpl)
}
