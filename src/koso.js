const ENTRY_URL = 'https://koso.ai/agents/ai-slop-detector'

function pick(bundle, pattern, label) {
  const match = bundle.match(pattern)
  if (!match) throw new Error(`koso discovery failed: ${label} not found in live bundle`)
  return match[1]
}

export async function discoverKoso(fetchImpl = fetch) {
  const page = await fetchImpl(ENTRY_URL)
  if (!page.ok) throw new Error(`koso page fetch failed with status ${page.status}`)
  const html = await page.text()
  const chunkPaths = [
    ...new Set([...html.matchAll(/(?:href|src)="(\/assets\/[^"]+\.js)"/g)].map((match) => match[1]))
  ]
  if (!chunkPaths.length) throw new Error('koso discovery failed: no script chunks in live page')
  const origin = new URL(ENTRY_URL).origin
  const chunks = await Promise.all(
    chunkPaths.map(async (path) => {
      const response = await fetchImpl(`${origin}${path}`)
      return response.ok ? response.text() : ''
    })
  )
  const bundle = chunks.find((chunk) => /\(\{site:[^}]+\}\)/.test(chunk))
  if (!bundle) throw new Error('koso discovery failed: site payload not found in live bundle')
  const endpointPath = pick(
    bundle,
    /fetch\("([^"]+)",\{method:"POST",headers:\{"Content-Type":"application\/json"\},body:JSON\.stringify\(/,
    'scan endpoint'
  )
  const pdfPathPrefix = bundle.match(/`(\/[^`]*\/pdf\/)\$\{/)?.[1] ?? null
  const shareParam = bundle.match(/\?([a-z])=\$\{[^}]*shareId[^}]*\}/)?.[1] ?? null
  return {
    origin,
    entryUrl: ENTRY_URL,
    endpoint: new URL(endpointPath, origin).toString(),
    pdfPathPrefix,
    shareParam
  }
}

export async function scanSite(config, site, fetchImpl = fetch) {
  const response = await fetchImpl(config.endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ site })
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    return {
      error: body?.error ?? `Koso scan failed with status ${response.status}.`,
      code: body?.code ?? null,
      status: response.status,
      events: []
    }
  }
  if (!response.body) throw new Error('koso scan returned no response body')
  const events = []
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue
      try {
        events.push(JSON.parse(line.slice(6)))
      } catch {}
    }
  }
  buffer += decoder.decode()
  if (buffer.startsWith('data: ')) {
    try {
      events.push(JSON.parse(buffer.slice(6)))
    } catch {}
  }
  const errorEvent = events.find((event) => event?.type === 'error')
  const resultEvent = events.find((event) => event?.type === 'result')
  return {
    events,
    result: resultEvent?.result ?? null,
    error: errorEvent?.message ?? null,
    code: errorEvent?.code ?? null,
    status: response.status
  }
}

function renderValue(lines, key, value, depth) {
  const pad = '  '.repeat(depth)
  if (Array.isArray(value)) {
    lines.push(`${pad}${key} (${value.length}):`)
    value.forEach((item, index) => renderValue(lines, `[${index}]`, item, depth + 1))
    return
  }
  if (value !== null && typeof value === 'object') {
    lines.push(`${pad}${key}:`)
    for (const [childKey, childValue] of Object.entries(value)) {
      renderValue(lines, childKey, childValue, depth + 1)
    }
    return
  }
  if (typeof value === 'string' && value.includes('\n')) {
    lines.push(`${pad}${key}:`)
    lines.push(value)
    return
  }
  lines.push(`${pad}${key}: ${String(value)}`)
}

export function formatScan(config, site, scan) {
  const lines = [`AI Slop Detector result for ${site}`, '']
  scan.events.forEach((event, index) => {
    lines.push(`Event ${index + 1}:`)
    for (const [key, value] of Object.entries(event)) {
      if (key === 'src' && typeof value === 'string' && value.startsWith('data:')) {
        lines.push('  src: (screenshot image in this message)')
      } else {
        renderValue(lines, key, value, 1)
      }
    }
    lines.push('')
  })
  const shareId = scan.result?.shareId
  if (shareId && config.shareParam) {
    lines.push(`Share this scan: ${config.entryUrl}?${config.shareParam}=${shareId}`)
  }
  if (shareId && config.pdfPathPrefix) {
    lines.push(`PDF: ${new URL(`${config.pdfPathPrefix}${shareId}`, config.origin).toString()}`)
  }
  lines.push(`Detector: ${config.entryUrl}`)
  return lines.join('\n')
}

