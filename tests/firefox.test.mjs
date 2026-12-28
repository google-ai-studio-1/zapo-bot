import { rmSync } from 'node:fs'
import Database from 'better-sqlite3'
import { openBotDatabase } from '../src/database.js'
import { resolveFirefoxVersion } from '../src/firefox.js'

function fail(message) {
  console.error('FAIL: ' + message)
  process.exitCode = 1
}

function check(condition, message) {
  if (!condition) fail(message)
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

rmSync('/tmp/zapo-bot-test', { recursive: true, force: true })
const db = openBotDatabase('/tmp/zapo-bot-test/firefox.sqlite')

function countVersionRows() {
  const raw = new Database('/tmp/zapo-bot-test/firefox.sqlite', { readonly: true })
  const row = raw.prepare("SELECT COUNT(*) AS n FROM settings WHERE key = 'firefox_version'").get()
  raw.close()
  return row.n
}

function okFetch(version) {
  return async () => ({ ok: true, json: async () => ({ LATEST_FIREFOX_VERSION: version }) })
}

async function failingFetch() {
  throw new Error('network down')
}

let result = await resolveFirefoxVersion(db, okFetch('146.0'))
check(result.version === null && result.source === 'unknown', 'first-run: expected unknown without a stored version, got ' + JSON.stringify(result))
await sleep(50)
check(await db.getFirefoxVersion() === '146.0', 'first-run: expected the background refresh to store 146.0, got ' + await db.getFirefoxVersion())
check(countVersionRows() === 1, 'first-run: expected exactly one stored version row')

result = await resolveFirefoxVersion(db, okFetch('147.0'))
check(result.version === '146.0' && result.source === 'stored', 'refresh: expected the stored version while the fetch runs in the background, got ' + JSON.stringify(result))
await sleep(50)
check(await db.getFirefoxVersion() === '147.0', 'refresh: expected the background refresh to store 147.0, got ' + await db.getFirefoxVersion())

result = await resolveFirefoxVersion(db, okFetch('146.0.1esr'))
await sleep(50)
check(await db.getFirefoxVersion() === '146.0.1esr', 'odd-format: expected a version like 146.0.1esr to be accepted, got ' + await db.getFirefoxVersion())

result = await resolveFirefoxVersion(db, okFetch('147.0a1'))
await sleep(50)
check(await db.getFirefoxVersion() === '147.0a1', 'odd-format: expected a version like 147.0a1 to be accepted, got ' + await db.getFirefoxVersion())

result = await resolveFirefoxVersion(db, failingFetch)
check(result.version === '147.0a1' && result.source === 'stored', 'fetch-fail: expected the stored version when the web does not respond, got ' + JSON.stringify(result))
await sleep(50)
check(await db.getFirefoxVersion() === '147.0a1', 'fetch-fail: expected the stored version to stay untouched')

result = await resolveFirefoxVersion(db, async () => ({ ok: true, json: async () => ({}) }))
await sleep(50)
check(result.version === '147.0a1' && result.source === 'stored', 'missing-version: expected the stored version when the response has no version, got ' + JSON.stringify(result))
check(await db.getFirefoxVersion() === '147.0a1', 'missing-version: expected the stored version to stay untouched')
await db.close()

const empty = openBotDatabase('/tmp/zapo-bot-test/empty.sqlite')
result = await resolveFirefoxVersion(empty, failingFetch)
check(result.version === null && result.source === 'unknown', 'no-stored-no-web: expected unknown instead of a startup failure, got ' + JSON.stringify(result))
await empty.close()

if (!process.exitCode) console.log('firefox tests passed')
