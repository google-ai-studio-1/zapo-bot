import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { createPinoLogger, parsePhoneJid, toUserJid } from 'zapo-js'
import { openBotDatabase } from './src/database.js'
import { resolveFirefoxVersion } from './src/firefox.js'
import { createAuthStore } from './src/authStore.js'
import { createBotClient } from './src/client.js'
import { loadPlugins } from './src/plugins.js'
import { createAccessChecker } from './src/access.js'
import { createRouter } from './src/router.js'
import { attachDecryptRecovery } from './src/decryptRecovery.js'
import { attachLayoutPhotos } from './src/layoutPhotos.js'
import { attachAlbumMedia } from './src/albumMedia.js'
import { isRetryableConnectError, shouldRetryDisconnect } from './src/connectPolicy.js'

const rootDir = dirname(fileURLToPath(import.meta.url))
const dataDir = join(rootDir, 'data')
const authPath = join(dataDir, 'auth.sqlite')
const botDbPath = join(dataDir, 'bot.sqlite')
const pluginsDir = join(rootDir, 'plugins')
const NUMBER_PATTERN = /^\d{7,15}$/

function sanitizeNumber(raw) {
  return raw.replace(/\D/g, '')
}

function askNumber() {
  return new Promise((resolve) => {
    process.stdout.write('Enter WhatsApp number (country code + number, digits only):\n')
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    let done = false
    const finish = (answer) => {
      if (done) return
      done = true
      rl.close()
      resolve(sanitizeNumber(answer))
    }
    rl.once('line', finish)
    rl.once('close', () => finish(''))
  })
}

function formatPairingCode(code) {
  return code.match(/.{1,4}/g)?.join('-') ?? code
}

async function main() {
  const startedAt = Date.now()
  const logger = await createPinoLogger({ level: 'info', pretty: true })
  mkdirSync(dataDir, { recursive: true })
  const db = openBotDatabase(botDbPath)
  const firefox = await resolveFirefoxVersion(db)
  logger.info(`Firefox version ${firefox.version ?? 'unknown'} (${firefox.source})`)
  let pairingNumber = await db.getLoginNumber()
  let ownerJid = pairingNumber ? parsePhoneJid(pairingNumber) : null
  const store = createAuthStore(authPath)
  const plugins = await loadPlugins(pluginsDir)
  logger.info(`Loaded ${plugins.size} plugins: ${[...plugins.keys()].join(', ')}`)

  let client = null
  let connected = false
  let pairingNeeded = false
  let shuttingDown = false
  let codeRequest = null
  let codePending = false

  const getClient = () => client
  function getOwnerJid() {
    if (ownerJid) return ownerJid
    const credentials = getClient()?.getCredentials()
    return credentials?.meJid ?? null
  }
  const getOwnerJids = () => {
    const jids = new Set()
    const current = getOwnerJid()
    if (current) jids.add(toUserJid(current))
    const credentials = getClient()?.getCredentials()
    if (credentials?.meJid) jids.add(toUserJid(credentials.meJid))
    if (credentials?.meLid) jids.add(toUserJid(credentials.meLid))
    return jids
  }
  async function getPairingNumber() {
    if (pairingNumber) return pairingNumber
    try {
      if (logger?.logger) logger.logger.level = 'silent'
    } catch {}
    let typed
    try {
      typed = await askNumber()
    } finally {
      try {
        if (logger?.logger) logger.logger.level = 'info'
      } catch {}
    }
    if (!NUMBER_PATTERN.test(typed)) {
      throw new Error('Number must be digits only, country code + number')
    }
    pairingNumber = typed
    ownerJid = parsePhoneJid(typed)
    return pairingNumber
  }
  const access = createAccessChecker(db, getOwnerJids)
  const router = createRouter({ getClient, db, plugins, pluginsDir, access, getOwnerJid, getOwnerJids, logger, startedAt, contacts: store.session('zapo-bot').contacts })
  async function reconnectNow(target) {
    if (shuttingDown || getClient() !== target) return
    try {
      await target.connect()
    } catch (error) {
      if (shuttingDown || getClient() !== target) return
      if (!isRetryableConnectError(error)) {
        logger.error(`Reconnect stopped: ${error.message}`)
        return
      }
      logger.warn(`Reconnect failed (${error.message}), trying again`)
      void reconnectNow(target)
    }
  }

  async function requestPairingCode() {
    if (codeRequest || codePending) return
    codeRequest = (async () => {
      try {
        const number = await getPairingNumber()
        const code = await getClient().auth.requestPairingCode(number)
        codePending = true
        logger.info(`Pairing code: ${formatPairingCode(code)}`)
        logger.info('Enter the code on your phone: WhatsApp > Linked Devices > Link with phone number')
      } catch (error) {
        logger.error(`Pairing code request failed: ${error.message}`)
      } finally {
        codeRequest = null
      }
    })()
  }

  async function rebuildClient() {
    codePending = false
    codeRequest = null
    try {
      await client.clearStoredState()
    } catch (error) {
      logger.warn(`Stored state clear failed during rebuild: ${error.message}`)
    }
    client = buildClient()
    try {
      await client.connect()
    } catch (error) {
      logger.error(`Connect after logout failed: ${error.message}`)
      void reconnectNow(client)
    }
    const credentials = client.getCredentials()
    if (credentials?.meJid) {
      logger.info(`Already paired as ${credentials.meJid}`)
    }
  }

  function buildClient() {
    const next = createBotClient(store, logger)
    for (const plugin of plugins.values()) {
      if (typeof plugin.setClient === 'function') {
        try { plugin.setClient(next, logger) } catch {}
      }
    }
    attachAlbumMedia(next)
    next.on('message', router)
    attachDecryptRecovery(next, { logger, isOwnJid: (jid) => getOwnerJids().has(toUserJid(jid)) })
    attachLayoutPhotos(next)
    next.on('auth_qr', () => {
      pairingNeeded = true
      void requestPairingCode()
    })
    next.on('auth_pairing_required', ({ forceManual }) => {
      if (forceManual) codePending = false
      void requestPairingCode()
    })
    next.on('auth_paired', async ({ credentials }) => {
      codePending = false
      pairingNeeded = false
      if (pairingNumber) await db.setLoginNumber(pairingNumber)
      logger.info(`Paired as ${credentials.meJid}`)
    })
    next.on('auth_passkey_required', ({ hasSigner }) => {
      logger.error(
        `Passkey required to link this account (signer configured: ${hasSigner}). Pairing cannot continue without a passkey assertion.`
      )
    })
    next.on('connection', (event) => {
      if (event.status === 'open') {
        connected = true
        pairingNeeded = false
        logger.info(`Connected to WhatsApp${event.isNewLogin ? ' (new login)' : ''}`)
        return
      }
      if (event.status !== 'close') return
      connected = false
      if (shuttingDown) return
      if (event.isLogout) {
        codePending = false
        codeRequest = null
        logger.error('Logged out by WhatsApp. Stored credentials were cleared. Returning to pairing.')
        void rebuildClient()
        return
      }
      if (!shouldRetryDisconnect(event.reason)) {
        logger.error(`Connection closed (${event.reason}). Not reconnecting automatically.`)
        return
      }
      logger.warn(`Connection closed (${event.reason}). Reconnecting.`)
      void reconnectNow(next)
    })
    return next
  }

  process.on('unhandledRejection', (error) => {
    logger.error(`Unhandled rejection: ${error?.message ?? error}`)
  })

  async function shutdown(signal) {
    if (shuttingDown) {
      process.exit(1)
      return
    }
    shuttingDown = true
    logger.info(`Shutting down (${signal})`)
    try {
      if (logger?.logger) logger.logger.level = 'silent'
    } catch {}
    try {
      await getClient()?.disconnect()
    } catch {}
    try {
      await db.close()
    } catch {}
    process.exit(0)
  }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGTSTP', () => {})

  client = buildClient()
  let connectedNow = false
  try {
    await client.connect()
    connectedNow = true
  } catch (error) {
    logger.error(`Initial connect failed: ${error.message}`)
    void reconnectNow(client)
  }
  if (connectedNow) {
    const credentials = client.getCredentials()
    if (credentials?.meJid) {
      logger.info(`Already paired as ${credentials.meJid}`)
    } else {
      logger.info('Waiting for pairing. The pairing code will be shown here.')
    }
  }
}

main().catch((error) => {
  console.error(`Fatal startup error: ${error.message}`)
  process.exit(1)
})
