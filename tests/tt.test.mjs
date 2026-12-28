import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  extractTikTokUrl,
  fetchMusicaldownChoices,
  parseResultPage,
  parseSubmitForm
} from '../src/musicaldown.js'
import tt from '../plugins/tt.js'

function check(condition, label) {
  assert.ok(condition, label)
}

check(
  extractTikTokUrl('look https://vm.tiktok.com/ZSGr1a8FU/ please') ===
    'https://vm.tiktok.com/ZSGr1a8FU/',
  'extract: short link'
)
check(
  extractTikTokUrl('https://lite.tiktok.com/@user/video/123') ===
    'https://lite.tiktok.com/@user/video/123',
  'extract: lite host'
)
check(extractTikTokUrl('https://example.com/@user/video/123') === null, 'extract: foreign host')
check(extractTikTokUrl('no link here') === null, 'extract: none')
check(
  extractTikTokUrl('see https://example.com/x then https://vt.tiktok.com/Zabc/') ===
    'https://vt.tiktok.com/Zabc/',
  'extract: skips foreign url before tiktok link'
)
check(
  extractTikTokUrl('(https://VM.TIKTOK.COM/Zabc/)') === 'https://vm.tiktok.com/Zabc/',
  'extract: uppercase host and wrapping punctuation'
)

const homeHtml = `<html><body>
<form id="submit-form" action="/download" method="POST">
<input name="_xYz" type="text" id="link_url" class="white-text validate" required>
<input name="_AbCdE" type="hidden" value="0123456789abcdef0123456789abcdef"/>
<input name="verify" type="hidden" value="1"/>
</form></body></html>`

const form = parseSubmitForm(homeHtml)
check(form.action === 'https://musicaldown.com/download', 'form: action')
check(form.linkField === '_xYz', 'form: link field by id hook')
check(form.fields._AbCdE === '0123456789abcdef0123456789abcdef', 'form: hidden token')
check(form.fields.verify === '1', 'form: verify field')
check(parseSubmitForm('<html></html>') === null, 'form: missing')

const videoHtml = `<html><body>
<h2 class="video-author white-text"><b>@jewwelitis</b></h2>
<p class="video-desc white-text">ini kah film terkutuk?</p>
<a style="width:100%;" href="https://fastdl.muscdn.app/v3?token=aaa" class="btn waves-effect waves-light orange download" data-event="mp4_download_click"><i class="material-icons left">arrow_downward</i>Download MP4</a>
<a href="https://fastdl.muscdn.app/v3?token=bbb" class="btn waves-effect waves-light orange download" data-event="hd_download_click"><i class="material-icons left">arrow_downward</i>Download MP4 [HD]</a>
<a href="https://fastdl.muscdn.app/v3?token=ccc" class="btn waves-effect waves-light orange download" data-event="watermark_download_click">Download MP4 [Watermark]</a>
<a href="https://fastdl.muscdn.app/v3?token=ddd" class="btn waves-effect waves-light orange download" data-event="mp3_download_click">Download MP3</a>
<a href="#modal2" class="waves-effect waves-light btn orange modal-trigger" data-event="share_button_click">Share</a>
</body></html>`

const video = parseResultPage(videoHtml)
check(video.choices.length === 4, 'video: four choices, share anchor excluded')
check(video.choices[0].kind === 'video' && video.choices[0].label === 'Download MP4', 'video: mp4 by data-event')
check(video.choices[1].kind === 'video-hd' && video.choices[1].label === 'Download MP4 [HD]', 'video: hd by data-event')
check(video.choices[2].kind === 'video-watermark', 'video: watermark kind')
check(video.choices[3].kind === 'audio' && video.choices[3].label === 'Download MP3', 'video: mp3 kind')
check(video.photos.length === 0, 'video: no photos')
const unknownEvent = parseResultPage(
  videoHtml.replace('mp4_download_click', 'future_download_click')
)
check(unknownEvent.choices.length === 3, 'video: unknown data-event skipped, never sent as video')

const relabeled = parseResultPage(
  videoHtml.replace('Download MP4 [HD]', 'Unduh Video Jernih')
)
check(
  relabeled.choices[1].kind === 'video-hd' && relabeled.choices[1].label === 'Unduh Video Jernih',
  'video: kind survives label change'
)

const photoHtml = `<html><body>
<h1 class="cushead white-text">Download Photos:</h1>
<div class="card blue-grey lighten-4"><div class="card-image"><img src="https://fastdl.muscdn.app/a/images/one" width="100%"></div><div class="card-action center"><a href="https://fastdl.muscdn.app/v3?token=p1" class="btn waves-effect waves-light orange">Download</a></div></div>
<div class="card blue-grey lighten-4"><div class="card-image"><img src="https://fastdl.muscdn.app/a/images/two" width="100%"></div><div class="card-action center"><a href="https://fastdl.muscdn.app/v3?token=p2" class="btn waves-effect waves-light orange">Download</a></div></div>
<a href="https://fastdl.muscdn.app/v3?token=mp3" class="btn waves-effect waves-light orange download" data-event="mp3_download_click"><i class="material-icons left">arrow_downward</i>Download MP3</a>
</body></html>`

const musicHtml = `<html><body>
<a href="https://fastdl.muscdn.app/v3?token=x" class="btn waves-effect waves-light orange download" data-event="mp3_download_click">Download MP3</a>
<a href="https://sf19.tiktokcdn-us.com/obj/tiktok-obj/1.mp3" class="btn waves-effect waves-light orange download" data-event="mp3_download_dclick">Download MP3 [2]</a>
</body></html>`

const music = parseResultPage(musicHtml)
check(music.choices.length === 2, 'music: two mp3 choices')
check(music.choices.every((choice) => choice.kind === 'audio'), 'music: both audio kind')
check(music.choices[1].label === 'Download MP3 [2]', 'music: second label verbatim')

const convertHtml = `<html><body>
<button class="btn waves-effect waves-light orange download" id="SlideButton" data-event="video_convert_click"><i class="material-icons left">arrow_downward</i>Convert Video Now</button>
<a href="https://fastdl.muscdn.app/v3?token=x" class="btn waves-effect waves-light orange download" data-event="mp3_download_click">Download MP3</a>
<script>fetch("https://render.muscdn.app/slider", { method: "POST", body: new URLSearchParams({ data: "eyJhdXRob3IiOiJ4In0=" }) })</script>
</body></html>`

const convert = parseResultPage(convertHtml)
check(convert.choices[0].kind === 'convert-video', 'convert: kind by button hook')
check(convert.choices[0].label === 'Convert Video Now', 'convert: label verbatim')
check(convert.choices[0].renderData === 'eyJhdXRob3IiOiJ4In0=', 'convert: render data captured')

const photo = parseResultPage(photoHtml)
check(photo.photos.length === 2, 'photo: two cards')
check(photo.photos[0].kind === 'photo' && photo.photos[0].label === 'Download', 'photo: label from site')
check(photo.choices.length === 1 && photo.choices[0].kind === 'audio', 'photo: mp3 choice')

function fakeResponse({ ok = true, status = 200, body = '', url = '', cookies = [] }) {
  return {
    ok,
    status,
    url,
    headers: {
      get: () => null,
      getSetCookie: () => cookies
    },
    text: async () => body,
    arrayBuffer: async () => new TextEncoder().encode(body).buffer
  }
}

let postedBody = null
const fetched = await fetchMusicaldownChoices('https://vm.tiktok.com/ZSGr1a8FU/', async (url, options) => {
  if (String(url) === 'https://musicaldown.com/') {
    return fakeResponse({ body: homeHtml, cookies: ['session_data=abc; Path=/'] })
  }
  postedBody = options.body
  check(options.headers.cookie.includes('session_data=abc'), 'fetch: session cookie forwarded')
  return fakeResponse({ body: videoHtml, url: 'https://musicaldown.com/download' })
})
check(fetched.choices.length === 4, 'fetch: choices parsed')
const posted = new URLSearchParams(postedBody)
check(posted.get('_xYz') === 'https://vm.tiktok.com/ZSGr1a8FU/', 'fetch: link in randomized field')
check(posted.get('_AbCdE') === '0123456789abcdef0123456789abcdef', 'fetch: token posted')

const invalid = await fetchMusicaldownChoices('https://vm.tiktok.com/nope/', async (url) => {
  if (String(url) === 'https://musicaldown.com/') return fakeResponse({ body: homeHtml })
  return fakeResponse({ body: '<html><body>No result</body></html>' })
})
check(invalid.error === 'no-choices', 'fetch: invalid link refusal')

const sent = []
const newsletterSent = []
const replies = []
const client = {
  message: {
    send: async (jid, content, options) => {
      const entry = { jid, content, options }
      if (content.type === 'video' && typeof content.media === 'string') {
        entry.mediaHead = readFileSync(content.media).subarray(0, 32)
      }
      sent.push(entry)
      return { id: 'tt-id' }
    }
  },
  newsletter: {
    send: async (jid, content) => {
      newsletterSent.push({ jid, content })
      return { id: 'tt-newsletter-id' }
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

const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])
const mp3Bytes = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])
const realFetch = globalThis.fetch
globalThis.fetch = async (url) => {
  const target = String(url)
  if (target === 'https://musicaldown.com/') {
    return fakeResponse({ body: homeHtml, cookies: ['session_data=abc; Path=/'] })
  }
  if (target === 'https://musicaldown.com/download') {
    return fakeResponse({ body: videoHtml, url: target })
  }
  if (target.includes('token=bbb')) {
    const fixtureDir = mkdtempSync(join(tmpdir(), 'tt-fixture-'))
    const fixturePath = join(fixtureDir, 'hd.mp4')
    execFileSync('ffmpeg', [
      '-v', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc=size=144x256:rate=10:duration=1',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
      '-brand', 'M4V ', '-movflags', '+faststart', fixturePath
    ])
    const m4vBytes = readFileSync(fixturePath)
    return {
      ok: true,
      status: 200,
      url: target,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(m4vBytes)
          controller.close()
        }
      }),
      headers: {
        get: () => 'application/octet-stream',
        getSetCookie: () => []
      }
    }
  }
  return {
    ok: true,
    status: 200,
    url: target,
    headers: {
      get: () => 'audio/mpeg',
      getSetCookie: () => []
    },
    arrayBuffer: async () =>
      mp3Bytes.buffer.slice(mp3Bytes.byteOffset, mp3Bytes.byteOffset + mp3Bytes.byteLength)
  }
}
try {
  await tt.execute(makeCtx(['https://vm.tiktok.com/ZSGr1a8FU/']))
  check(sent.length === 1 && sent[0].content.listMessage, 'plugin: list message sent')
  const rows = sent[0].content.listMessage.sections[0].rows
  check(rows.length === 4, 'plugin: four rows')
  check(rows[1].title === 'Download MP4 [HD]', 'plugin: verbatim label')
  check(rows[1].rowId.startsWith('tt:'), 'plugin: row id prefix')

  sent.length = 0
  await tt.handleSelect(makeCtx([]), rows[1].rowId)
  check(sent.length === 1 && sent[0].content.type === 'video', 'plugin: hd row sends video')
  check(sent[0].content.mimetype === 'video/mp4', 'plugin: m4v-branded hd sent as video/mp4')
  check(
    sent[0].mediaHead?.toString('latin1', 8, 12) === 'isom',
    'plugin: m4v-branded hd remuxed to isom brand'
  )

  sent.length = 0
  await tt.handleSelect(makeCtx([]), rows[3].rowId)
  check(sent.length === 1 && sent[0].content.type === 'audio', 'plugin: mp3 row sends audio')
  check(!('caption' in sent[0].content), 'plugin: no caption on sent media')

  replies.length = 0
  await tt.handleSelect(makeCtx([]), 'tt:00000000-0000-4000-8000-000000000000:0')
  check(replies[0].includes('expired'), 'plugin: expired selection refused')

  replies.length = 0
  await tt.execute(makeCtx(['https://vm.tiktok.com/ZSGr1a8FU/'], '120363415234971896@newsletter'))
  check(newsletterSent.length === 0 && replies[0].includes('Channels do not support'), 'plugin channel: refused, no channel support')

  replies.length = 0
  await tt.execute(makeCtx(['not-a-link']))
  check(replies[0].startsWith('Usage: .tt'), 'plugin: usage on bad input')
} finally {
  globalThis.fetch = realFetch
}

console.log('tt tests passed')
