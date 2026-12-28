#!/usr/bin/env node
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import muse from '../plugins/muse.js'
import museset from '../plugins/museset.js'
import { openBotDatabase } from '../src/database.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'

function fail(message) {
  console.error('FAIL: ' + message)
  process.exitCode = 1
}

function sendTextFrame(socket, text) {
  const payload = Buffer.from(text, 'utf8')
  let header
  if (payload.length < 126) {
    header = Buffer.from([0x81, payload.length])
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4)
    header[0] = 0x81
    header[1] = 126
    header.writeUInt16BE(payload.length, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x81
    header[1] = 127
    header.writeBigUInt64BE(BigInt(payload.length), 2)
  }
  socket.write(Buffer.concat([header, payload]))
}

function startStub() {
  const asks = []
  const answers = new Map()
  const sockets = new Set()
  let connections = 0
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (req.method === 'POST' && url.pathname === '/api/ask') {
      let body = ''
      req.on('data', (chunk) => { body += chunk })
      req.on('end', () => {
        if (req.headers['x-bridge-key'] !== KEY) {
          res.writeHead(401, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: 'unauthorized' }))
          return
        }
        const data = JSON.parse(body)
        asks.push(data)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true, id: data.id }))
      })
      return
    }
    if (req.method === 'GET' && url.pathname === '/api/answer') {
      if (req.headers['x-bridge-key'] !== KEY) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'unauthorized' }))
        return
      }
      const id = url.searchParams.get('id')
      if (answers.has(id)) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ status: 'answered', id, answer: answers.get(id) }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ status: 'pending', id }))
      return
    }
    if (req.method === 'GET' && url.pathname === '/api/question') {
      if (req.headers['x-bridge-key'] !== KEY) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'unauthorized' }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ questions: [] }))
      return
    }
    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'not found' }))
  })
  server.on('upgrade', (req, socket) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname !== '/ws' || url.searchParams.get('key') !== KEY) {
      socket.destroy()
      return
    }
    const accept = createHash('sha1')
      .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64')
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
    )
    connections += 1
    sockets.add(socket)
    socket.on('data', () => {})
    socket.on('close', () => sockets.delete(socket))
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        server,
        url: 'http://127.0.0.1:' + server.address().port,
        asks,
        setAnswer: (id, answer) => answers.set(id, answer),
        push: (id, answer) => {
          for (const socket of sockets) sendTextFrame(socket, JSON.stringify({ type: 'answer', id, answer }))
        },
        connections: () => connections,
        closeAll: () => { for (const socket of [...sockets]) socket.destroy() },
      })
    })
  })
}

async function waitFor(check, timeoutMs, label) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  fail(label)
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-ws-test-'))
  const stub = await startStub()
  const db = openBotDatabase(path.join(tmp, 'bot.sqlite'))
  const db2 = openBotDatabase(path.join(tmp, 'bot2.sqlite'))
  const sent = []
  let failEdits = false
  const fakeClient = {
    message: {
      send: async (jid, text, options) => {
        sent.push({ jid, text, options })
        if (options?.editKey && failEdits) throw new Error('edit failed')
      },
    },
    getCredentials: () => ({ meLid: '111@lid', meJid: '222@s.whatsapp.net' }),
  }
  const fakeLogger = { info() {}, warn() {}, error() {} }
  const chatJid = '123@s.whatsapp.net'

  try {
    const noQuestionReplies = []
    await muse.execute({
      args: [],
      reply: async (text) => { noQuestionReplies.push(text) },
      db,
      chatJid,
      plugins: new Map(),
    })
    if (noQuestionReplies[0] !== 'Usage: .muse <question>') fail('empty question was not rejected with usage')
    const emptyDb = openBotDatabase(path.join(tmp, 'bot-empty.sqlite'))
    const noConfigReplies = []
    await muse.execute({
      args: ['berapa', '1+1'],
      reply: async (text) => { noConfigReplies.push(text) },
      db: emptyDb,
      chatJid,
      plugins: new Map(),
    })
    if (!noConfigReplies.some((text) => text.includes('not configured'))) fail('missing bridge config was not reported')
    await emptyDb.close()
    const notOwnerReplies = []
    await museset.execute({
      args: [stub.url, KEY],
      isOwner: false,
      reply: async (text) => { notOwnerReplies.push(text) },
      db,
      plugins: new Map(),
    })
    if (notOwnerReplies[0] !== 'Only the owner can use this command.') fail('non-owner museset was not rejected')

    muse.setClient(fakeClient, fakeLogger)
    await db.setBridgeConfig(stub.url, KEY)

    const replies = []
    await muse.execute({
      args: ['berapa', '1+1'],
      reply: async (text) => { replies.push(text) },
      db,
      chatJid,
      plugins: new Map(),
    })
    if (stub.asks.length !== 1 || stub.asks[0].question !== 'berapa 1+1') fail('question was not posted to the bridge')
    const pending = await db.listPending()
    if (pending.length !== 1) fail('question was not stored as pending')
    if (!replies.some((text) => text.includes('Question sent'))) fail('no sent acknowledgement was replied')
    const questionId = pending[0].id

    await waitFor(() => stub.connections() >= 1, 5000, 'websocket never connected')
    stub.setAnswer(questionId, '2')
    stub.push(questionId, '2')
    await waitFor(() => sent.some((row) => row.text === '2'), 5000, 'pushed answer was not delivered')
    if (sent.find((row) => row.text === '2')?.jid !== chatJid) fail('pushed answer went to the wrong chat')
    if ((await db.listPending()).length !== 0) fail('pending was not removed after delivery')

    await db.addPending('q2', chatJid, 'complex question')
    stub.setAnswer('q2', 'ans2')
    stub.closeAll()
    await waitFor(() => stub.connections() >= 2, 12000, 'websocket never reconnected')
    await waitFor(() => sent.some((row) => row.text === 'ans2'), 5000, 'resync did not deliver the pending answer')
    if ((await db.listPending()).some((row) => row.id === 'q2')) fail('resynced pending was not removed')

    const replies3 = []
    await muse.execute({
      args: ['berapa', '2+2'],
      reply: async (text) => { replies3.push(text); return { id: 'ack-msg-1' } },
      db,
      chatJid,
      plugins: new Map(),
    })
    const pending2 = (await db.listPending()).find((row) => row.question === 'berapa 2+2')
    if (!pending2) fail('second question was not stored as pending')
    if (pending2.ackMessageId !== 'ack-msg-1') fail('ack message id was not stored: ' + JSON.stringify(pending2))
    stub.setAnswer(pending2.id, '4')
    stub.push(pending2.id, '4')
    await waitFor(() => sent.some((row) => row.text === '4'), 5000, 'edited answer was not delivered')
    const edited = sent.find((row) => row.text === '4')
    if (edited?.options?.editKey?.id !== 'ack-msg-1') fail('answer did not edit the ack message: ' + JSON.stringify(edited?.options))
    if (edited?.options?.editKey?.participant !== '111@lid') fail('edit did not use the bot LID as participant: ' + JSON.stringify(edited?.options))
    if ((await db.listPending()).some((row) => row.id === pending2.id)) fail('edited pending was not removed')

    failEdits = true
    const replies4 = []
    await muse.execute({
      args: ['berapa', '3+3'],
      reply: async (text) => { replies4.push(text); return { id: 'ack-msg-2' } },
      db,
      chatJid,
      plugins: new Map(),
    })
    const pending3 = (await db.listPending()).find((row) => row.question === 'berapa 3+3')
    if (!pending3) fail('third question was not stored as pending')
    stub.setAnswer(pending3.id, '6')
    stub.push(pending3.id, '6')
    await waitFor(() => sent.some((row) => row.text === '6' && !row.options?.editKey), 5000, 'failed edit did not fall back to a new message')
    if (!sent.some((row) => row.text === '6' && row.options?.editKey?.id === 'ack-msg-2')) fail('failed edit was not attempted first')
    if ((await db.listPending()).some((row) => row.id === pending3.id)) fail('fallback pending was not removed')
    failEdits = false

    const replies2 = []
    const musesetCtx = (args, targetDb) => ({
      args,
      isOwner: true,
      reply: async (text) => { replies2.push(text) },
      db: targetDb,
      plugins: new Map([['muse', muse]]),
    })
    await museset.execute(musesetCtx([stub.url, 'wrongkey'], db2))
    if (!replies2.some((text) => text.includes('wrong'))) fail('wrong key was not rejected')
    if (await db2.getBridgeConfig()) fail('wrong key was saved')
    await museset.execute(musesetCtx(['http://127.0.0.1:1', KEY], db2))
    if (!replies2.some((text) => text.includes('Could not reach'))) fail('unreachable URL was not rejected')
    if (await db2.getBridgeConfig()) fail('unreachable URL was saved')
    await museset.execute(musesetCtx([stub.url + '/extra/', KEY], db2))
    if (!replies2.some((text) => text.includes('Bridge configured'))) fail('good key was not accepted')
    const saved = await db2.getBridgeConfig()
    if (!saved || saved.url !== stub.url) fail('stored URL was not normalized to the origin: ' + JSON.stringify(saved))

    if (process.exitCode !== 1) console.log('muse-ws test passed: push delivery, reconnect resync, ack edit, edit fallback, museset key check')
  } finally {
    muse.close()
    stub.closeAll()
    stub.server.close()
    try { await db.close() } catch {}
    try { await db2.close() } catch {}
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

main().catch((error) => fail('unexpected error: ' + error.message)).finally(() => process.exit(process.exitCode || 0))
