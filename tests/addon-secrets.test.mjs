import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPinoLogger } from 'zapo-js'
import { createAuthStore } from '../src/authStore.js'
import { createBotClient } from '../src/client.js'

const dir = mkdtempSync(join(tmpdir(), 'addon-secrets-test-'))
const path = join(dir, 'auth.sqlite')
const secret = new Uint8Array(32).fill(7)

const store = createAuthStore(path)
const session = store.session('zapo-bot')
await session.messageSecret.set('MSGID1', { secret, senderJid: '123@s.whatsapp.net' })
const got = await session.messageSecret.get('MSGID1')
assert.equal(got?.senderJid, '123@s.whatsapp.net')
assert.equal(got?.secret.length, 32)

const reopened = createAuthStore(path)
const reopenedSession = reopened.session('zapo-bot')
const kept = await reopenedSession.messageSecret.get('MSGID1')
assert.equal(kept?.senderJid, '123@s.whatsapp.net', 'secret did not survive a store reopen')
assert.equal(kept?.secret.length, 32)

const logger = await createPinoLogger({ level: 'silent' })
const client = createBotClient(store, logger)
assert.equal(client.options.addons?.persistAllSecrets, true)
await client.disconnect().catch(() => {})

console.log('addon-secrets test passed')
