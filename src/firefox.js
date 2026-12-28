const VERSIONS_URL = 'https://product-details.mozilla.org/1.0/firefox_versions.json'

async function fetchLatestVersion(fetchImpl) {
  const response = await fetchImpl(VERSIONS_URL)
  if (!response.ok) {
    throw new Error(`Firefox version fetch failed with HTTP ${response.status}`)
  }
  const data = await response.json()
  const version = data?.LATEST_FIREFOX_VERSION
  if (typeof version !== 'string' || version.trim() === '') {
    throw new Error('Firefox version fetch returned an unexpected response')
  }
  return version.trim()
}

export async function resolveFirefoxVersion(db, fetchImpl = fetch) {
  const stored = await db.getFirefoxVersion()
  fetchLatestVersion(fetchImpl).then(async (version) => {
    if (version !== stored) await db.setFirefoxVersion(version)
  }).catch(() => {})
  if (stored) return { version: stored, source: 'stored' }
  return { version: null, source: 'unknown' }
}
