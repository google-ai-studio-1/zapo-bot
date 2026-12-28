import { WaClient } from 'zapo-js'

const NO_TIMEOUT_MS = 2 ** 31 - 1

export function isOfflineMessageStanza(node) {
  return node?.tag === 'message' && node.attrs?.offline !== undefined && node.attrs?.category !== 'peer'
}

export function createBotClient(store, logger) {
  const client = new WaClient(
    {
      store,
      sessionId: 'zapo-bot',
      history: { enabled: false },
      addons: { persistAllSecrets: true },
      deviceBrowser: 'firefox',
      deviceOsDisplayName: 'Linux',
      noisePq: 'enable',
      iqTimeoutMs: NO_TIMEOUT_MS,
      nodeQueryTimeoutMs: NO_TIMEOUT_MS,
      keepAliveIntervalMs: NO_TIMEOUT_MS,
      deadSocketTimeoutMs: NO_TIMEOUT_MS,
      mediaTimeoutMs: NO_TIMEOUT_MS,
      appStateSyncTimeoutMs: NO_TIMEOUT_MS,
      signalFetchKeyBundlesTimeoutMs: NO_TIMEOUT_MS,
      messageAckTimeoutMs: NO_TIMEOUT_MS,
      messageMaxAttempts: 1,
      messageRetryDelayMs: 0,
      writeBehind: { flushTimeoutMs: NO_TIMEOUT_MS }
    },
    logger
  )
  client.lowlevel.registerIncomingStanzaFilter(isOfflineMessageStanza)
  return client
}
