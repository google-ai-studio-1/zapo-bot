import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPinoLogger } from 'zapo-js'
import { hasPqPreKeyStore } from 'zapo-js/store'
import { createAuthStore } from '../src/authStore.js'
import { createBotClient } from '../src/client.js'

const dir = mkdtempSync(join(tmpdir(), 'post-quantum-test-'))
const path = join(dir, 'auth.sqlite')

const store = createAuthStore(path)
const session = store.session('zapo-bot')
assert.equal(hasPqPreKeyStore(session.preKey), true, 'sqlite preKey store does not implement the post-quantum methods')

const key = await webcrypto.subtle.generateKey({ name: 'ML-KEM-512' }, true, ['encapsulateKey', 'decapsulateKey'])
assert.ok(key.publicKey, 'runtime cannot generate an ML-KEM-512 key')

const logger = await createPinoLogger({ level: 'silent' })
const client = createBotClient(store, logger)
assert.equal(client.options.noisePq, 'enable')
for (const key of [
  'iqTimeoutMs',
  'nodeQueryTimeoutMs',
  'keepAliveIntervalMs',
  'deadSocketTimeoutMs',
  'mediaTimeoutMs',
  'appStateSyncTimeoutMs',
  'signalFetchKeyBundlesTimeoutMs',
  'messageAckTimeoutMs'
]) {
  assert.equal(client.options[key], 2 ** 31 - 1, `${key} is not disabled`)
}
assert.equal(client.options.messageMaxAttempts, 1)
assert.equal(client.options.messageRetryDelayMs, 0)
assert.equal(client.options.writeBehind.flushTimeoutMs, 2 ** 31 - 1)
await client.disconnect().catch(() => {})

console.log('post-quantum test passed')
