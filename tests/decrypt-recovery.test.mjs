import { EventEmitter } from 'node:events'
import { attachDecryptRecovery } from '../src/decryptRecovery.js'

class FakeClient extends EventEmitter {
  constructor() {
    super()
    this.syncCalls = []
    this.message = {
      syncSignalSession: async (jid, options) => {
        this.syncCalls.push({ jid, options })
      }
    }
  }
}

const logs = []
const logger = {
  info: (message) => logs.push(`info: ${message}`),
  warn: (message) => logs.push(`warn: ${message}`)
}
const client = new FakeClient()
attachDecryptRecovery(client, { logger, isOwnJid: (jid) => jid === '111@s.whatsapp.net' })

function emitFailure(stanzaId, reason, attrs, content = [{ tag: 'enc', attrs: { type: 'skmsg' } }]) {
  client.emit('debug_unhandled_stanza', {
    rawNode: { tag: 'message', attrs, content },
    stanzaId,
    chatJid: attrs.from,
    stanzaType: 'text',
    offline: false,
    reason
  })
}

function emitMessage(id, from, participant, fromMe) {
  client.emit('message', {
    key: { remoteJid: from, participant, fromMe, id },
    message: { conversation: 'hi' }
  })
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const groupA = { from: '123@g.us', participant: '6281234567890@s.whatsapp.net', type: 'text' }
const groupB = { from: '123@g.us', participant: '6289999999999@s.whatsapp.net', type: 'text' }

emitFailure('MSG-A', 'message.decrypt_failed.skmsg', groupA)
await sleep(20)
emitFailure('MSG-A', 'message.decrypt_failed.skmsg', groupA)
await sleep(20)
emitFailure('MSG-A', 'message.decrypt_failed.skmsg', groupA)
await sleep(20)
emitFailure('MSG-B', 'message.decrypt_failed.skmsg', groupB)
await sleep(20)
emitMessage('MSG-B', '123@g.us', '6289999999999@s.whatsapp.net', false)
await sleep(20)
emitFailure('MSG-B', 'message.decrypt_failed.skmsg', groupB)
await sleep(20)
emitFailure('MSG-C', 'message.decrypt_failed.skmsg', groupB)
await sleep(20)
emitFailure('MSG-C', 'message.decrypt_failed.skmsg', groupB)
await sleep(20)
emitFailure('MSG-D', 'unhandled.message', { from: '123@g.us', participant: '6285555555555@s.whatsapp.net', type: 'text' }, [])
await sleep(20)
emitFailure('MSG-E', 'message.decrypt_failed.skmsg', { from: '123@g.us', participant: '111@s.whatsapp.net', type: 'text' })
await sleep(20)
emitFailure('MSG-F', 'message.msmsg.missing_payload', groupA, [{ tag: 'enc', attrs: { type: 'msmsg' } }])
await sleep(20)
emitFailure('MSG-F', 'message.msmsg.missing_payload', groupA, [{ tag: 'enc', attrs: { type: 'msmsg' } }])
await sleep(20)

console.log('sync calls:', JSON.stringify(client.syncCalls))
console.log('logs:', JSON.stringify(logs))
if (client.syncCalls.length !== 2) {
  console.log(`ERROR: expected 2 sync calls, got ${client.syncCalls.length}`)
  process.exitCode = 1
}
const first = client.syncCalls[0]
if (first?.jid !== '6281234567890@s.whatsapp.net' || first?.options?.force !== true) {
  console.log('ERROR: first sync call has wrong target or options')
  process.exitCode = 1
}
const second = client.syncCalls[1]
if (second?.jid !== '6289999999999@s.whatsapp.net' || second?.options?.force !== true) {
  console.log('ERROR: second sync call has wrong target or options')
  process.exitCode = 1
}
console.log('decrypt recovery test done')
