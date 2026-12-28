import assert from 'node:assert/strict'
import {
  captureScreenshot,
  choicesFromForms,
  fetchCaptureChoices,
  parseCaptureForms
} from '../src/screenshotmachine.js'
import sm from '../plugins/sm.js'

function check(condition, message) {
  assert.ok(condition, message)
}

const homepage = `
<form action="#" method="post" data-form="homepage-form">
  <input type="text" id="home-url-screenshot" name="url" value="">
  <input type="radio" name="device" checked="checked" value="desktop" id="desktopDevice">
  <label for="desktopDevice">Desktop</label>
  <input type="radio" name="device" value="tablet" id="tableDevice">
  <label for="tableDevice">Tablet</label>
  <input type="radio" name="device" value="phone" id="phoneDevice">
  <label for="phoneDevice">Phone</label>
  <input type="checkbox" name="full" id="fullInput">
  <label for="fullInput">Full-page screenshot</label>
  <input type="hidden" name="cacheLimit" value="0">
</form>
<form action="#" method="post" data-form="homepage-pdf-form">
  <input type="text" id="home-url-pdf" name="url" value="">
  <input type="radio" name="orientation" id="portraitOrientation" checked="checked" value="portrait">
  <label for="portraitOrientation">Portrait</label>
  <input type="radio" name="orientation" id="landscapeOrientation" value="landscape">
  <label for="landscapeOrientation">Landscape</label>
  <input type="checkbox" name="print" id="printInput">
  <label for="printInput">Optimize for print</label>
  <input type="checkbox" name="zoom" id="zoomInput">
  <label for="zoomInput">Zoom 50%</label>
</form>`

const choices = choicesFromForms(parseCaptureForms(homepage))
check(choices.length === 14, 'choices: 6 screenshot + 8 pdf combinations')
check(choices[0].label === 'Desktop', 'choices: first label verbatim')
check(choices[1].label === 'Desktop + Full-page screenshot', 'choices: full-page combination')
check(choices[1].fields.full === 'on' && choices[1].fields.cacheLimit === '0', 'choices: checkbox and hidden fields carried')
check(choices[13].label === 'PDF + Landscape + Optimize for print + Zoom 50%', 'choices: pdf full combination')
check(choices[13].fields.orientation === 'landscape' && choices[13].fields.print === 'on', 'choices: pdf fields')

const renamed = homepage.replace('Desktop', 'Meja').replace('Full-page screenshot', 'Penuh')
const renamedChoices = choicesFromForms(parseCaptureForms(renamed))
check(renamedChoices.length === 14 && renamedChoices[0].fields.device === 'desktop', 'choices: label text change does not break identification')
check(renamedChoices[0].label === 'Meja', 'choices: new label shown verbatim')

check(parseCaptureForms('<html></html>').length === 0, 'parse: no forms')

function fakeResponse({ ok = true, status = 200, body = '', json = null, cookies = [] }) {
  return {
    ok,
    status,
    headers: {
      get: () => null,
      getSetCookie: () => cookies
    },
    text: async () => body,
    json: async () => {
      if (json === null) throw new Error('not json')
      return json
    }
  }
}

const fetched = await fetchCaptureChoices(async () => fakeResponse({ body: homepage }))
check(fetched.choices.length === 14, 'fetch choices: parsed from homepage')
const fetchedEmpty = await fetchCaptureChoices(async () => fakeResponse({ body: '<html></html>' }))
check(fetchedEmpty.error === 'no-choices', 'fetch choices: empty page refused')

let captureBody = null
const captured = await captureScreenshot('google.com', choices[0], async (url, options) => {
  captureBody = String(options.body)
  return fakeResponse({
    json: { status: 'success', link: 'serve.php?file=result' },
    cookies: ['PHPSESSID=abc; path=/']
  })
})
check(captured.link === 'https://www.screenshotmachine.com/serve.php?file=result', 'capture: link resolved')
check(captured.cookie === 'PHPSESSID=abc', 'capture: session cookie carried')
check(captureBody.includes('url=google.com') && captureBody.includes('device=desktop'), 'capture: form fields posted')

const invalid = await captureScreenshot('bad', choices[0], async () =>
  fakeResponse({ json: { status: 'error', message: 'Invalid URL address.' } })
)
check(invalid.error === 'capture-failed' && invalid.message === 'Invalid URL address.', 'capture: server refusal surfaced')

const sent = []
const replies = []
const client = {
  message: {
    send: async (jid, content, options) => {
      sent.push({ jid, content, options })
      return { id: 'sm-id' }
    }
  },
  newsletter: { send: async () => ({ id: 'sm-newsletter-id' }) }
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
globalThis.fetch = async (url, options) => {
  const target = String(url)
  if (target === 'https://www.screenshotmachine.com/') {
    return { ok: true, status: 200, text: async () => homepage }
  }
  if (target.includes('capture')) {
    return {
      ok: true,
      status: 200,
      headers: { getSetCookie: () => ['PHPSESSID=abc; path=/'] },
      json: async () => ({ status: 'success', link: 'serve.php?file=result' })
    }
  }
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])
  return new Response(jpeg, { status: 200, headers: { 'content-type': 'image/jpeg' } })
}
try {
  await sm.execute(makeCtx(['google.com']))
  check(sent.length === 1, 'plugin: 14 choices in one list message')
  check(sent[0].content.listMessage.sections.length === 2, 'plugin: screenshot and pdf sections')
  const rows = sent[0].content.listMessage.sections.flatMap((section) => section.rows)
  check(rows.length === 14, 'plugin: every choice present')
  check(rows[0].title === 'Desktop' && rows[13].title.includes('Zoom 50%'), 'plugin: verbatim labels')

  sent.length = 0
  await sm.handleSelect(makeCtx([]), rows[0].rowId)
  check(sent.length === 1 && sent[0].content.type === 'image', 'plugin: tap sends screenshot image')
  check(sent[0].content.caption === undefined, 'plugin: no caption')

  replies.length = 0
  await sm.handleSelect(makeCtx([]), 'sm:00000000-0000-0000-0000-000000000000:0')
  check(replies.length === 1 && replies[0].includes('expired'), 'plugin: expired tap refused once')

  replies.length = 0
  await sm.execute(makeCtx(['google.com'], '120363415234971896@newsletter'))
  check(replies.length === 1 && replies[0].includes('Channels do not support'), 'plugin: channel refused')

  replies.length = 0
  await sm.execute(makeCtx([]))
  check(replies.length === 1 && replies[0].startsWith('Usage: .sm'), 'plugin: usage without url')
} finally {
  globalThis.fetch = realFetch
}

console.log('sm tests passed')
