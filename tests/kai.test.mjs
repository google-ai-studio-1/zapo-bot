import assert from 'node:assert/strict'
import { discoverKoso, formatScan, scanSite } from '../src/koso.js'
import kai from '../plugins/kai.js'

function check(condition, message) {
  assert.ok(condition, message)
}

const page = '<link href="/assets/index-abc.js"><link href="/assets/agents.ai-slop-detector-def.js">'
const bundle =
  'fetch("/api/agents/ai-slop-detector",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(g)});' +
  'o({site:g});o({share:g});o({site:g,snapshot:f});' +
  'pdfHref:M.shareId?`/api/agents/ai-slop-detector/pdf/${M.shareId}`:null;' +
  'Se=M?.shareId?`${ue}?r=${M.shareId}`:""'

function textResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => body,
    json: async () => JSON.parse(body)
  }
}

const signInBundle =
  'fetch("/api/agents/sign-in",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(g)})'
const config = await discoverKoso(async (url) => {
  const target = String(url)
  if (target === 'https://koso.ai/agents/ai-slop-detector') return textResponse(page)
  if (target.endsWith('index-abc.js')) return textResponse(signInBundle)
  if (target.endsWith('.js')) return textResponse(bundle)
  throw new Error(`unexpected fetch ${target}`)
})
check(config.endpoint === 'https://koso.ai/api/agents/ai-slop-detector', 'discovery: endpoint from bundle')
check(config.pdfPathPrefix === '/api/agents/ai-slop-detector/pdf/', 'discovery: pdf prefix from bundle')
check(config.shareParam === 'r', 'discovery: share param from bundle')

await assert.rejects(
  discoverKoso(async () => textResponse('<html></html>')),
  /no script chunks/,
  'discovery: empty page refused'
)

const events = [
  { type: 'stage', stage: 'capture', status: 'done', method: 'browser', finalUrl: 'https://google.com/', note: 'cached' },
  { type: 'screenshot', src: '/api/agents/ai-slop-detector/shot/abc123', cssWidth: 1280, cssHeight: 800 },
  {
    type: 'stage',
    stage: 'measure',
    status: 'done',
    findings: [
      {
        p: 1,
        fix: 'Pick one solid brand colour.',
        key: 'purple_gradient',
        name: 'Purple gradient',
        about: 'A gradient running through purple.',
        rects: [{ h: 1032, w: 4816, x: -1768, y: -128 }],
        source: 'code',
        status: 'present',
        weight: 3,
        category: 'colour',
        evidence: '4 gradients found.'
      },
      {
        p: 0,
        fix: 'Set the headline in one solid colour.',
        key: 'gradient_text',
        name: 'Gradient headline text',
        about: 'Headline words filled with a gradient.',
        rects: [],
        source: 'code',
        status: 'absent',
        weight: 2,
        category: 'colour',
        evidence: 'All headline text is a solid colour.'
      }
    ],
    humans: [
      {
        key: 'own_layout',
        name: 'Its own layout',
        source: 'jev',
        p: 0.79,
        present: true,
        evidence: "The section order is the page's own.",
        about: 'The page does not follow the standard order.'
      }
    ],
    note: 'ok'
  },
  {
    type: 'stage',
    stage: 'judge',
    status: 'done',
    findings: [],
    humans: [],
    sections: [{ index: 0, y: 0, h: 843, kind: 'hero', kindLabel: 'The opening hero', stock: 0.13, heading: '' }],
    determinations: {
      builder: { key: 'bolt', label: 'Bolt', confidence: 0.36 },
      templatedness: { score: 3.96, confidence: 0.98, label: 'Indistinguishable from a starter template' }
    },
    note: 'ok'
  },
  {
    type: 'stage',
    stage: 'score',
    status: 'done',
    score: {
      index: 51,
      tier: 'templated',
      tierLabel: 'Templated',
      tierLine: 'Half template, half decisions.',
      points: 5,
      templatedness: 0.99,
      humanSignals: 1,
      topFixes: [{ key: 'purple_gradient', name: 'Purple gradient', fix: 'Pick one solid brand colour.', points: 3 }]
    },
    note: 'ok'
  },
  {
    type: 'result',
    result: {
      url: 'https://google.com/',
      host: 'google.com',
      slopIndex: 51,
      tier: 'templated',
      tierLabel: 'Templated',
      builder: 'Bolt',
      archetype: 'The SaaS template',
      topFix: 'Purple gradient',
      method: 'browser',
      fixPrompt: 'My landing page scored 51/100.\n\nFix them in order.',
      report: '**Slop Index:** 51/100 | Templated\n\nHalf template, half decisions.',
      shareId: 'abc123',
      cached: true,
      scannedAt: '2026-12-28T09:59:01.695Z'
    }
  }
]

function sseResponse(list) {
  const body = list.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'text/event-stream' },
    body: new Response(body).body,
    json: async () => {
      throw new Error('not json')
    }
  }
}

let posted = null
const scan = await scanSite(config, 'google.com', async (url, options) => {
  posted = { url: String(url), body: JSON.parse(options.body) }
  return sseResponse(events)
})
check(posted.url === config.endpoint && posted.body.site === 'google.com', 'scan: site posted verbatim')
check(scan.events.length === events.length && scan.result.slopIndex === 51, 'scan: every SSE event kept')

const formatted = formatScan(config, 'google.com', scan)
function leaves(value, out = []) {
  if (Array.isArray(value)) value.forEach((item) => leaves(item, out))
  else if (value !== null && typeof value === 'object') Object.values(value).forEach((item) => leaves(item, out))
  else out.push(String(value))
  return out
}
for (const leaf of leaves(events)) {
  check(formatted.includes(leaf), `format: leaf value present verbatim: ${leaf.slice(0, 60)}`)
}
check(formatted.includes('Share this scan: https://koso.ai/agents/ai-slop-detector?r=abc123'), 'format: share link')
check(formatted.includes('PDF: https://koso.ai/api/agents/ai-slop-detector/pdf/abc123'), 'format: pdf link')

const refused = await scanSite(config, 'not a url !!!', async () => ({
  ok: false,
  status: 400,
  headers: { get: () => null },
  json: async () => ({ error: "That doesn't look like a web page. Try something like linear.app or a full URL." })
}))
check(refused.status === 400 && refused.error.includes("doesn't look like a web page"), 'scan: server refusal verbatim')

const login = await scanSite(config, 'google.com', async () => ({
  ok: false,
  status: 401,
  headers: { get: () => null },
  json: async () => ({ error: 'Sign in to keep scanning.', code: 'login_required' })
}))
check(login.code === 'login_required', 'scan: login_required code kept')

const errorScan = await scanSite(config, 'https://nonexistent.example', async () =>
  sseResponse([
    { type: 'stage', stage: 'capture', status: 'start' },
    { type: 'error', message: 'That address points somewhere private.', code: 'page_unreachable' }
  ])
)
check(errorScan.error === 'That address points somewhere private.' && errorScan.code === 'page_unreachable', 'scan: SSE error kept')
check(formatScan(config, 'https://nonexistent.example', errorScan).includes('page_unreachable'), 'format: SSE error shown in full')

const sent = []
const replies = []
const client = {
  message: {
    send: async (jid, content, options) => {
      sent.push({ jid, content, options, via: 'message' })
      return { id: 'kai-id' }
    }
  },
  newsletter: {
    send: async (jid, content, options) => {
      sent.push({ jid, content, options, via: 'newsletter' })
      return { id: 'kai-newsletter-id' }
    }
  }
}
function makeCtx(args, chatJid = '6281234567890@s.whatsapp.net') {
  return {
    client,
    args,
    chatJid,
    isGroup: chatJid.endsWith('@g.us'),
    event: { key: { remoteJid: chatJid, id: 'CMD1' }, message: {} },
    logger: { warn: () => {} },
    reply: async (text) => {
      replies.push(text)
    }
  }
}

const realFetch = globalThis.fetch
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9])
globalThis.fetch = async (url, options) => {
  const target = String(url)
  if (target === 'https://koso.ai/agents/ai-slop-detector') return textResponse(page)
  if (target.endsWith('index-abc.js')) return textResponse(signInBundle)
  if (target.endsWith('.js')) return textResponse(bundle)
  if (target === config.endpoint) {
    const body = JSON.parse(options.body)
    if (body.site === 'not a url !!!') {
      return {
        ok: false,
        status: 400,
        headers: { get: () => null },
        json: async () => ({ error: "That doesn't look like a web page. Try something like linear.app or a full URL." })
      }
    }
    return sseResponse(events)
  }
  if (target === 'https://koso.ai/api/agents/ai-slop-detector/shot/abc123') {
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'image/jpeg' },
      body: new Response(jpeg).body
    }
  }
  throw new Error(`unexpected fetch ${target}`)
}
try {
  await kai.execute(makeCtx(['google.com']))
  check(replies.length === 0, 'plugin: no separate progress reply in private chat')
  check(sent.length === 1, 'plugin: result is exactly one message in private chat')
  check(sent[0].content.type === 'image', 'plugin: the one message is the screenshot image')
  for (const leaf of leaves(events)) {
    check(sent[0].content.caption.includes(leaf), `plugin: caption leaf value verbatim: ${leaf.slice(0, 60)}`)
  }
  check(sent[0].content.caption.includes('Share this scan: https://koso.ai/agents/ai-slop-detector?r=abc123'), 'plugin: share link in the same message')
  check(sent[0].content.caption.includes('PDF: https://koso.ai/api/agents/ai-slop-detector/pdf/abc123'), 'plugin: pdf link in the same message')

  sent.length = 0
  replies.length = 0
  await kai.execute(makeCtx(['https://www.google.com/search?q=ai', 'slop'], '120363000000000000@g.us'))
  check(replies.length === 0, 'plugin: no separate progress reply in group')
  check(sent.length === 1 && sent[0].jid.endsWith('@g.us'), 'plugin: result is exactly one group message')
  check(sent[0].content.type === 'image' && sent[0].content.caption.includes('AI Slop Detector result for https://www.google.com/search?q=ai slop'), 'plugin: multi-word input joined verbatim in the one message')

  sent.length = 0
  replies.length = 0
  await kai.execute(makeCtx(['google.com'], '120363415234971896@newsletter'))
  check(replies.length === 0, 'plugin: no progress post in channel')
  check(sent.length === 1 && sent[0].via === 'newsletter', 'plugin: result is exactly one channel post')
  check(sent[0].content.type === 'image' && sent[0].content.caption.includes('purple_gradient'), 'plugin: channel post carries screenshot and full response together')

  sent.length = 0
  replies.length = 0
  await kai.execute(makeCtx(['not', 'a', 'url', '!!!']))
  check(replies.some((text) => text.includes("doesn't look like a web page")), 'plugin: server refusal replied verbatim')

  replies.length = 0
  await kai.execute(makeCtx([]))
  check(replies.length === 1 && replies[0].startsWith('Usage: .kai'), 'plugin: usage without url')
} finally {
  globalThis.fetch = realFetch
}

console.log('kai tests passed')
