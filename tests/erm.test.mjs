import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import erm from '../plugins/erm.js'
import st from '../plugins/st.js'
import { extractErm, findContextInfo, formatErmText } from '../src/rawMessage.js'

assert.equal(erm.name, 'erm')
assert.equal(st.name, 'st')
assert.equal(st.usage, '.st <text>')

const rawSource = readFileSync(new URL('../src/rawMessage.js', import.meta.url), 'utf8')
const indexSource = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
for (const banned of ['debug_transport', 'debug_decrypted', 'snapshot', 'attachRawCapture', 'new Map', 'quotedProtoBytesReencoded', 'messageProtoBytesReencoded', 'source:', 'note:']) {
  assert.equal(rawSource.includes(banned), false, banned)
  assert.equal(indexSource.includes(banned), false, banned)
}

const quotedEvent = {
  key: { remoteJid: '123@g.us', id: 'CMD1', participant: '6281@s.whatsapp.net' },
  message: {
    extendedTextMessage: {
      text: '.erm',
      contextInfo: {
        stanzaId: 'Q1',
        participant: '6282@s.whatsapp.net',
        remoteJid: '123@g.us',
        quotedMessage: { conversation: 'halo raw', extendedTextMessage: { contextInfo: { stanzaId: 'INNER' } } }
      }
    }
  }
}
const extracted = extractErm(quotedEvent)
assert.deepEqual(extracted, quotedEvent.message.extendedTextMessage.contextInfo)
assert.equal(findContextInfo(quotedEvent.message).stanzaId, 'Q1')

const captionEvent = {
  key: { remoteJid: '6281@s.whatsapp.net', id: 'CMD2' },
  message: { imageMessage: { caption: '.erm', contextInfo: { stanzaId: 'Q2', quotedMessage: { conversation: 'gambar' } } } }
}
assert.equal(extractErm(captionEvent).stanzaId, 'Q2')
assert.equal(extractErm(captionEvent).quotedMessage.conversation, 'gambar')

const bareEvent = { key: { remoteJid: '6281@s.whatsapp.net', id: 'CMD3' }, message: { conversation: '.erm' } }
const bare = extractErm(bareEvent)
assert.deepEqual(bare, { key: bareEvent.key, message: bareEvent.message })
assert.equal(formatErmText(bareEvent).includes('note'), false)

function makeCtx({ isOwner = true, chatJid = '6281@s.whatsapp.net', event }) {
  const sent = []
  return {
    sent,
    ctx: {
      isOwner,
      chatJid,
      args: [],
      event,
      client: {
        message: { send: async (jid, content, options) => { sent.push({ jid, content, options }); return { id: 'out' } } },
        newsletter: { send: async (jid, content) => { sent.push({ jid, content }); return { id: 'out' } } }
      },
      reply: async (text) => { sent.push({ reply: text }) },
      logger: { warn: () => {} }
    }
  }
}

let run = makeCtx({ chatJid: '123@g.us', event: quotedEvent })
await erm.execute(run.ctx)
assert.match(run.sent[0].content, /halo raw/)
assert.equal(run.sent[0].content.includes('quotedProtoBytesReencoded'), false)
assert.equal(run.sent[0].content.includes('"source"'), false)
assert.equal(run.sent[0].content.includes('"note"'), false)

run = makeCtx({ isOwner: false, event: bareEvent })
await erm.execute(run.ctx)
assert.match(run.sent[0].reply, /Only the owner/)

run = makeCtx({ chatJid: '123@newsletter', event: { key: { remoteJid: '123@newsletter', id: 'NLCMD' }, message: { conversation: '.erm' } } })
await erm.execute(run.ctx)
assert.equal(run.sent[0].jid, '123@newsletter')
assert.match(run.sent[0].content, /NLCMD/)

const ermSource = readFileSync(new URL('../plugins/erm.js', import.meta.url), 'utf8')
for (const banned of ['MAX_CHARS', 'chunkCode', '10000']) assert.equal(ermSource.includes(banned), false, banned)
const hugeEvent = { key: { remoteJid: '6281@s.whatsapp.net', id: 'HUGE' }, message: { extendedTextMessage: { text: '.erm', contextInfo: { stanzaId: 'QHUGE', quotedMessage: { conversation: 'x'.repeat(50000) } } } } }
run = makeCtx({ event: hugeEvent })
await erm.execute(run.ctx)
assert.equal(run.sent.length, 1)
assert.equal(run.sent[0].content.includes('x'.repeat(50000)), true)
console.log('erm tests passed')
