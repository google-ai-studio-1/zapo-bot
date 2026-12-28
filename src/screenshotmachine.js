const ORIGIN = 'https://www.screenshotmachine.com'
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

function attr(tag, name) {
  return tag.match(new RegExp(`${name}="([^"]*)"`))?.[1] ?? null
}

function decodeEntities(text) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
}

export function parseCaptureForms(html) {
  const forms = []
  for (const formMatch of html.matchAll(/<form[^>]*data-form="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g)) {
    const [, formName, body] = formMatch
    if (!formName.includes('homepage')) continue
    const labels = new Map()
    for (const labelMatch of body.matchAll(/<label[^>]*for="([^"]+)"[^>]*>([\s\S]*?)<\/label>/g)) {
      labels.set(labelMatch[1], decodeEntities(labelMatch[2].replace(/<[^>]+>/g, '').trim()))
    }
    const radioGroups = new Map()
    const checkboxes = []
    const hidden = {}
    for (const inputMatch of body.matchAll(/<input[^>]*>/g)) {
      const tag = inputMatch[0]
      const type = attr(tag, 'type')
      const name = attr(tag, 'name')
      if (!name || name === 'url') continue
      const id = attr(tag, 'id')
      const label = (id && labels.get(id)) || name
      if (type === 'radio') {
        if (!radioGroups.has(name)) radioGroups.set(name, [])
        radioGroups.get(name).push({ name, value: attr(tag, 'value') ?? 'on', label })
      } else if (type === 'checkbox') {
        checkboxes.push({ name, value: attr(tag, 'value') ?? 'on', label })
      } else if (type === 'hidden') {
        hidden[name] = attr(tag, 'value') ?? ''
      }
    }
    if (radioGroups.size === 0 && checkboxes.length === 0) continue
    forms.push({
      kind: formName.includes('pdf') ? 'pdf' : 'screenshot',
      radioGroups: [...radioGroups.values()],
      checkboxes,
      hidden
    })
  }
  return forms
}

export function choicesFromForms(forms) {
  const choices = []
  for (const form of forms) {
    let combos = [[]]
    for (const group of form.radioGroups) {
      combos = combos.flatMap((combo) => group.map((option) => [...combo, option]))
    }
    for (const checkbox of form.checkboxes) {
      combos = combos.flatMap((combo) => [combo, [...combo, checkbox]])
    }
    for (const combo of combos) {
      const fields = { ...form.hidden }
      for (const option of combo) fields[option.name] = option.value
      const labels = combo.map((option) => option.label)
      choices.push({
        kind: form.kind,
        fields,
        label: form.kind === 'pdf' ? ['PDF', ...labels].join(' + ') : labels.join(' + ')
      })
    }
  }
  return choices
}

export async function fetchCaptureChoices(fetchImpl = fetch) {
  const response = await fetchImpl(`${ORIGIN}/`, { headers: { 'user-agent': USER_AGENT } })
  if (!response.ok) return { error: 'fetch-failed', status: response.status }
  const choices = choicesFromForms(parseCaptureForms(await response.text()))
  if (choices.length === 0) return { error: 'no-choices', status: response.status }
  return { choices }
}

function cookieHeaderFrom(response) {
  const setCookies =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean)
  return setCookies
    .map((entry) => entry.split(';')[0].trim())
    .filter((pair) => pair.includes('='))
    .join('; ')
}

export async function captureScreenshot(url, choice, fetchImpl = fetch) {
  const endpoint = choice.kind === 'pdf' ? 'capture-pdf.php' : 'capture.php'
  const body = new URLSearchParams({ url, ...choice.fields })
  const response = await fetchImpl(`${ORIGIN}/${endpoint}`, {
    method: 'POST',
    headers: {
      'user-agent': USER_AGENT,
      referer: `${ORIGIN}/`,
      'content-type': 'application/x-www-form-urlencoded'
    },
    body
  })
  if (!response.ok) return { error: 'fetch-failed', status: response.status }
  const data = await response.json().catch(() => null)
  if (!data) return { error: 'bad-response', status: response.status }
  if (data.status !== 'success' || !data.link) {
    return { error: 'capture-failed', message: data.message ?? null, status: response.status }
  }
  return { link: new URL(data.link, `${ORIGIN}/`).toString(), cookie: cookieHeaderFrom(response) }
}

export async function downloadCapture(link, cookie, fetchImpl = fetch) {
  const headers = { 'user-agent': USER_AGENT, referer: `${ORIGIN}/` }
  if (cookie) headers.cookie = cookie
  const response = await fetchImpl(link, { headers, redirect: 'follow' })
  if (!response.ok || !response.body) {
    throw new Error(`download failed with status ${response.status}`)
  }
  return response
}
