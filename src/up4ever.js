import { createReadStream } from 'node:fs'
import { randomInt } from 'node:crypto'

const SITE_ORIGIN = 'https://www.up-4ever.net'
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const THREAD_COUNT = 4
const CHUNK_MIN_BYTES = 1024 * 1024
const CHUNK_MAX_BYTES = 100 * 1024 * 1024
const CHUNK_MAX_RETRIES = 5
const SIZE_UNITS = { kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 }

export function parseSizeLimitBytes(html) {
  if (typeof html !== 'string') return null
  const table = html.match(/<table[^>]*class="[^"]*\bu4-cmp\b[^"]*"[^>]*>([\s\S]*?)<\/table>/i)
  if (!table) return null
  for (const rowMatch of table[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...rowMatch[1].matchAll(/<t[dh]([^>]*)>([\s\S]*?)<\/t[dh]>/gi)].map(
      (cell) => ({ attrs: cell[1], inner: cell[2] })
    )
    const feat = cells.find((cell) => /\bu4-cmp__feat\b/.test(cell.attrs))
    const prem = cells.find((cell) => /\bu4-cmp__prem\b/.test(cell.attrs))
    const plain = cells.filter((cell) => cell !== feat && cell !== prem)
    if (!feat || !prem || plain.length !== 2) continue
    const values = plain.map((cell) => parseSizeValue(cell.inner))
    if (!values[0] || !values[1]) continue
    if (values[1] <= values[0]) continue
    if (parseSizeValue(prem.inner)) continue
    return values[0]
  }
  return null
}

function parseSizeValue(innerHtml) {
  const text = innerHtml.replace(/<[^>]*>/g, '').trim()
  const match = text.match(/^([\d]+(?:[.,]\d+)?)\s*(KB|MB|GB|TB)$/i)
  if (!match) return null
  const amount = Number(match[1].replace(',', '.'))
  if (!Number.isFinite(amount) || amount <= 0) return null
  return Math.round(amount * SIZE_UNITS[match[2].toLowerCase()])
}

export async function fetchSizeLimitBytes(fetchImpl = fetch) {
  try {
    const response = await fetchImpl(`${SITE_ORIGIN}/premium/`, {
      headers: { 'user-agent': USER_AGENT }
    })
    if (!response.ok) return null
    return parseSizeLimitBytes(await response.text())
  } catch {
    return null
  }
}

async function postForm(fetchImpl, url, fields) {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'user-agent': USER_AGENT,
      'content-type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams(fields)
  })
  const text = await response.text()
  let parsed = null
  try {
    parsed = JSON.parse(text)
  } catch {}
  return { status: response.status, parsed, text }
}

function chunkPlan(fileSize) {
  const chunkSize = Math.min(
    Math.max(Math.ceil(fileSize / THREAD_COUNT), CHUNK_MIN_BYTES),
    CHUNK_MAX_BYTES
  )
  const chunks = []
  for (let start = 0; start < fileSize; start += chunkSize) {
    chunks.push({ start, end: Math.min(start + chunkSize, fileSize) - 1 })
  }
  if (chunks.length === 0) chunks.push({ start: 0, end: -1 })
  return chunks
}

async function putChunk(fetchImpl, cgiUrl, sid, filePath, chunk) {
  for (let attempt = 0; attempt <= CHUNK_MAX_RETRIES; attempt++) {
    try {
      const body =
        chunk.end >= chunk.start
          ? createReadStream(filePath, { start: chunk.start, end: chunk.end })
          : Buffer.alloc(0)
      const response = await fetchImpl(`${cgiUrl}/put_chunk_mt.cgi`, {
        method: 'PUT',
        headers: {
          'user-agent': USER_AGENT,
          'content-type': 'application/octet-stream',
          'x-upload-sid': sid,
          'x-seek-to': String(chunk.start)
        },
        body,
        duplex: 'half'
      })
      const text = await response.text()
      let parsed = null
      try {
        parsed = JSON.parse(text)
      } catch {}
      if (response.ok && parsed?.status === 'OK') return true
    } catch {}
  }
  return false
}

export async function uploadToUp4ever({ filePath, fileName, fileSize }, fetchImpl = fetch) {
  const prerequest = await postForm(fetchImpl, `${SITE_ORIGIN}/`, {
    op: 'start_upload',
    file_name: fileName,
    file_descr: '',
    file_public: '1',
    file_size: String(fileSize)
  })
  const cgiUrl = prerequest.parsed?.url
  if (!prerequest.parsed || typeof cgiUrl !== 'string' || !cgiUrl.startsWith('https://')) {
    return { error: 'prerequest-failed', status: prerequest.status }
  }
  const sid = Array.from({ length: 16 }, () => randomInt(0, 10)).join('')
  const chunks = chunkPlan(fileSize)
  let next = 0
  let failed = false
  async function worker() {
    while (!failed && next < chunks.length) {
      const chunk = chunks[next]
      next += 1
      if (!(await putChunk(fetchImpl, cgiUrl, sid, filePath, chunk))) failed = true
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(THREAD_COUNT, chunks.length) }, () => worker())
  )
  if (failed) return { error: 'chunk-failed' }
  const imported = await postForm(fetchImpl, `${cgiUrl}/api.cgi`, {
    op: 'import_file',
    sid,
    fname: fileName,
    sess_id: '',
    file_descr: '',
    file_public: '1',
    link_rcpt: '',
    link_pass: '',
    to_folder: ''
  })
  if (!imported.parsed) return { error: 'import-failed', status: imported.status }
  if (typeof imported.parsed.error === 'string') {
    return {
      error: imported.parsed.error === 'file is too big' ? 'too-big' : 'server-error',
      serverError: imported.parsed.error,
      status: imported.status
    }
  }
  const url = imported.parsed.links?.download_link
  if (imported.parsed.status !== 'OK' || typeof url !== 'string' || !url.startsWith('https://')) {
    return { error: 'import-failed', status: imported.status }
  }
  return { url, fileCode: imported.parsed.file_code ?? null }
}
