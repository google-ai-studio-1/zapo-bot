import { randomUUID } from 'node:crypto'
import { editChatMessage, sendToChat } from '../src/chatSend.js'

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

let waClient = null
let logger = null
let dbRef = null
let socket = null
let lastConfig = null
let lastSignature = null
let closing = false

function trimUrl(url) {
  return url.endsWith('/') ? url.slice(0, -1) : url
}

function signature(config) {
  return config.url + '|' + config.key
}

function wsUrl(config) {
  const origin = new URL(trimUrl(config.url)).origin
  return origin.replace(/^http/, 'ws') + '/ws?key=' + encodeURIComponent(config.key)
}

function logInfo(message) {
  try { logger?.info(message) } catch {}
}

function logError(message) {
  try { logger?.error(message) } catch {}
}

async function fetchAnswer(config, id) {
  try {
    const response = await fetch(`${trimUrl(config.url)}/api/answer?id=${encodeURIComponent(id)}`, {
      headers: { 'x-bridge-key': config.key, 'user-agent': USER_AGENT },
    })
    if (!response.ok) return null
    return response.json()
  } catch {
    return null
  }
}

async function postQuestion(config, id, question) {
  try {
    const response = await fetch(`${trimUrl(config.url)}/api/ask`, {
      method: 'POST',
      headers: { 'x-bridge-key': config.key, 'content-type': 'application/json', 'user-agent': USER_AGENT },
      body: JSON.stringify({ id, question }),
    })
    return response.ok
  } catch {
    return false
  }
}

async function deliverAnswer(pending, answer) {
  if (pending.ackMessageId) {
    const credentials = typeof waClient.getCredentials === 'function' ? waClient.getCredentials() : null
    const participant = credentials?.meLid ?? credentials?.meJid
    try {
      await editChatMessage(waClient, pending.chatJid, pending.ackMessageId, answer, participant)
      return
    } catch (error) {
      logError('Editing Muse ack failed, sending as a new message: ' + error.message)
    }
  }
  await sendToChat(waClient, pending.chatJid, answer)
}

async function handleAnswer(id, answer) {
  if (!dbRef) return
  const pending = (await dbRef.listPending()).find((row) => row.id === id)
  if (!pending) return
  if (!waClient) {
    logError('Muse answer arrived but the WhatsApp client is not ready, keeping it pending')
    return
  }
  try {
    await deliverAnswer(pending, answer)
    await dbRef.deletePending(id)
    logInfo('Delivered Muse answer for ' + id)
  } catch (error) {
    logError('Delivering Muse answer failed: ' + error.message)
  }
}

async function resync(config) {
  if (!dbRef) return
  let pending = []
  try {
    pending = await dbRef.listPending()
  } catch {
    return
  }
  for (const row of pending) {
    const data = await fetchAnswer(config, row.id)
    if (data && data.status === 'answered' && typeof data.answer === 'string') {
      await handleAnswer(row.id, data.answer)
    }
  }
}

function connect(config) {
  let url
  try {
    url = wsUrl(config)
  } catch {
    return false
  }
  closing = false
  lastConfig = config
  lastSignature = signature(config)
  const ws = new WebSocket(url)
  socket = ws
  let opened = false
  ws.addEventListener('open', () => {
    opened = true
    logInfo('Muse bridge socket open')
    void resync(config)
  })
  ws.addEventListener('message', (event) => {
    let data = null
    try {
      data = JSON.parse(event.data)
    } catch {
      return
    }
    if (data && data.type === 'answer' && typeof data.id === 'string' && typeof data.answer === 'string') {
      void handleAnswer(data.id, data.answer)
    }
  })
  ws.addEventListener('close', () => {
    if (socket === ws) socket = null
    if (closing) return
    if (!opened) {
      logInfo('Muse bridge unreachable, will retry on the next question or reconnect')
      return
    }
    logInfo('Muse bridge socket closed, reconnecting')
    if (lastConfig) ensureConnection(lastConfig)
  })
  ws.addEventListener('error', () => {
    logError('Muse bridge socket error')
  })
  return true
}

function ensureConnection(config) {
  const nextSignature = signature(config)
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    if (lastSignature === nextSignature) return true
    closing = true
    try { socket.close() } catch {}
    socket = null
  }
  return connect(config)
}

export default {
  name: 'muse',
  description: 'Ask Muse a question and get the answer back',
  usage: '.muse <question>',
  setClient(client, nextLogger) {
    if (client && client !== waClient) {
      try {
        client.on('connection', (event) => {
          if (event?.status === 'open' && lastConfig && dbRef && !socket) {
            void ensureConnection(lastConfig)
          }
        })
      } catch {}
    }
    waClient = client
    logger = nextLogger
    if (socket && socket.readyState === WebSocket.OPEN && lastConfig && dbRef) {
      void resync(lastConfig)
    }
  },
  reconnect() {
    if (socket) {
      closing = true
      try { socket.close() } catch {}
      socket = null
    }
    if (lastConfig && dbRef) ensureConnection(lastConfig)
  },
  close() {
    if (socket) {
      closing = true
      try { socket.close() } catch {}
      socket = null
    }
  },
  async execute(ctx) {
    const question = ctx.args.join(' ').trim()
    if (!question) {
      await ctx.reply('Usage: .muse <question>')
      return
    }
    if (typeof WebSocket === 'undefined') {
      await ctx.reply('This bot needs Node.js 22 or newer for the Muse bridge. Update Node.js in Termux and restart the bot.')
      return
    }
    dbRef = ctx.db
    const config = await ctx.db.getBridgeConfig()
    if (!config) {
      await ctx.reply('Bridge is not configured. Ask the owner to run .museset <url> <key>.')
      return
    }
    const id = randomUUID()
    try {
      await ctx.db.addPending(id, ctx.chatJid, question)
    } catch {
      await ctx.reply('Could not store the question. Try again later.')
      return
    }
    let posted = false
    try {
      posted = await postQuestion(config, id, question)
    } catch {
      posted = false
    }
    if (!posted) {
      try { await ctx.db.deletePending(id) } catch {}
      await ctx.reply('Could not reach the Muse bridge. Try again later.')
      return
    }
    try {
      ensureConnection(config)
    } catch {
      logError('Muse bridge socket failed to start')
    }
    const ack = await ctx.reply('Question sent to Muse. The answer will arrive here when it is ready.')
    if (ack?.id) {
      try { await ctx.db.setAckMessage(id, ack.id) } catch {}
    }
  }
}
