import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import rrm from '../plugins/rrm.js'
import { formatErmText } from '../src/rawMessage.js'
import { isSendableProto, protoFromParsed, resolveResendProto } from '../src/resendRaw.js'

assert.equal(rrm.name, 'rrm')
assert.equal(rrm.usage, '.rrm (reply to a .erm message)')

const source = readFileSync(new URL('../plugins/rrm.js', import.meta.url), 'utf8')
  + readFileSync(new URL('../src/resendRaw.js', import.meta.url), 'utf8')
for (const banned of ['MAX_CHARS', 'setTimeout', 'new Map', 'snapshot', 'debug_transport']) {
  assert.equal(source.includes(banned), false, banned)
}

const listProto = {
  listMessage: {
    title: 'ShareText',
    description: 'Pick syntax highlighting',
    buttonText: 'Syntax',
    listType: 1,
    sections: [{ title: 'Syntax', rows: [{ rowId: 'st:syntax:none', title: 'No syntax highlighting' }] }],
    footerText: 'sharetext.io'
  }
}
assert.deepEqual(protoFromParsed({ stanzaId: 'Q1', participant: '6282@s.whatsapp.net', quotedMessage: listProto }), listProto)
assert.deepEqual(protoFromParsed({ key: { id: 'K1' }, message: { conversation: 'halo' } }), { conversation: 'halo' })
assert.deepEqual(protoFromParsed(listProto), listProto)
assert.equal(protoFromParsed({ hello: 'world' }), null)
assert.equal(isSendableProto(listProto), true)
assert.equal(isSendableProto({ conversation: 'halo' }), true)
assert.equal(isSendableProto({ unknownField: { a: 1 } }), false)
assert.equal(isSendableProto(null), false)

function ermReplyEvent(originalProto) {
  const ermEvent = {
    key: { remoteJid: '123@g.us', id: 'ERMCMD', participant: '6281@s.whatsapp.net' },
    message: {
      extendedTextMessage: {
        text: '.erm',
        contextInfo: {
          stanzaId: 'Q1',
          participant: '6282@s.whatsapp.net',
          remoteJid: '123@g.us',
          quotedMessage: originalProto
        }
      }
    }
  }
  const ermOutput = formatErmText(ermEvent)
  return {
    key: { remoteJid: '123@g.us', id: 'RRMCMD', participant: '6281@s.whatsapp.net' },
    message: {
      extendedTextMessage: {
        text: '.rrm',
        contextInfo: {
          stanzaId: 'ERMOUT',
          participant: '6281@s.whatsapp.net',
          remoteJid: '123@g.us',
          quotedMessage: { extendedTextMessage: { text: ermOutput } }
        }
      }
    }
  }
}

assert.deepEqual(resolveResendProto(ermReplyEvent(listProto)).message, listProto)
assert.deepEqual(resolveResendProto(ermReplyEvent({ conversation: 'halo raw' })).message, { conversation: 'halo raw' })

const directReply = {
  key: { remoteJid: '6281@s.whatsapp.net', id: 'D1' },
  message: { extendedTextMessage: { text: '.rrm', contextInfo: { stanzaId: 'Q9', quotedMessage: { conversation: 'direct' } } } }
}
assert.deepEqual(resolveResendProto(directReply).message, { conversation: 'direct' })

const argsEvent = {
  key: { remoteJid: '6281@s.whatsapp.net', id: 'A1' },
  message: { conversation: `.rrm ${JSON.stringify({ quotedMessage: { conversation: 'from json' } })}` }
}
assert.deepEqual(resolveResendProto(argsEvent).message, { conversation: 'from json' })

const bytesEvent = {
  key: { remoteJid: '6281@s.whatsapp.net', id: 'B1' },
  message: { conversation: `.rrm ${JSON.stringify({ imageMessage: { url: 'https://example.com/i', mimetype: 'image/jpeg', fileSha256: { type: 'Buffer', data: [1, 2, 3] } } })}` }
}
assert.deepEqual([...resolveResendProto(bytesEvent).message.imageMessage.fileSha256], [1, 2, 3])

assert.equal(resolveResendProto({ key: { id: 'U1' }, message: { conversation: '.rrm' } }).error, 'usage')
assert.equal(resolveResendProto({ key: { id: 'U2' }, message: { conversation: '.rrm not json' } }).error, 'invalid')
assert.equal(resolveResendProto({ key: { id: 'U3' }, message: { conversation: '.rrm {"hello":"world"}' } }).error, 'invalid')

function makeCtx({ isOwner = true, chatJid = '123@g.us', event, failSend = false }) {
  const sent = []
  return {
    sent,
    ctx: {
      isOwner,
      chatJid,
      args: [],
      event,
      client: {
        message: {
          send: async (jid, content, options) => {
            if (failSend) throw new Error('send failed')
            sent.push({ via: 'message', jid, content, options })
            return { id: 'out' }
          }
        },
        newsletter: {
          send: async (jid, content, options) => {
            sent.push({ via: 'newsletter', jid, content, options })
            return { id: 'out' }
          }
        }
      },
      reply: async (text) => { sent.push({ reply: text }) },
      logger: { warn: () => {} }
    }
  }
}

let run = makeCtx({ event: ermReplyEvent(listProto) })
await rrm.execute(run.ctx)
assert.equal(run.sent.length, 1)
assert.equal(run.sent[0].via, 'message')
assert.deepEqual(run.sent[0].content, listProto)
assert.equal(run.sent[0].options, undefined)

run = makeCtx({ chatJid: '123@newsletter', event: ermReplyEvent({ conversation: 'channel raw' }) })
await rrm.execute(run.ctx)
assert.equal(run.sent[0].via, 'newsletter')
assert.deepEqual(run.sent[0].content, { conversation: 'channel raw' })

run = makeCtx({ isOwner: false, event: ermReplyEvent(listProto) })
await rrm.execute(run.ctx)
assert.match(run.sent[0].reply, /Only the owner/)

run = makeCtx({ event: { key: { id: 'U1' }, message: { conversation: '.rrm' } } })
await rrm.execute(run.ctx)
assert.match(run.sent[0].reply, /Reply to a \.erm message/)

run = makeCtx({ event: { key: { id: 'U3' }, message: { conversation: '.rrm {"hello":"world"}' } } })
await rrm.execute(run.ctx)
assert.match(run.sent[0].reply, /not a valid raw message/)

run = makeCtx({ event: ermReplyEvent(listProto), failSend: true })
await rrm.execute(run.ctx)
assert.match(run.sent[0].reply, /Could not resend/)

console.log('rrm tests passed')
