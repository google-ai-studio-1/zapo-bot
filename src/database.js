import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const SETTING_FIREFOX_VERSION = 'firefox_version'
const SETTING_SELF_MODE = 'self_mode'
const SETTING_LOGIN_NUMBER = 'login_number'
const SETTING_BRIDGE_URL = 'bridge_url'
const SETTING_BRIDGE_KEY = 'bridge_key'

export function openBotDatabase(path) {
  mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = FULL')
  db.pragma('foreign_keys = ON')
  const integrity = db.pragma('integrity_check', { simple: true })
  if (integrity !== 'ok') {
    db.close()
    throw new Error(`Bot database failed integrity check: ${integrity}`)
  }
  db.exec(
    'CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS allows (kind TEXT NOT NULL, jid TEXT NOT NULL, PRIMARY KEY (kind, jid));' +
    'CREATE TABLE IF NOT EXISTS muse_pending (id TEXT PRIMARY KEY, chat_jid TEXT NOT NULL, question TEXT NOT NULL, created_at TEXT NOT NULL, ack_message_id TEXT);'
  )
  if (!db.prepare('PRAGMA table_info(muse_pending)').all().some((row) => row.name === 'ack_message_id')) {
    db.exec('ALTER TABLE muse_pending ADD COLUMN ack_message_id TEXT')
  }
  const getSetting = db.prepare('SELECT value FROM settings WHERE key = ?')
  const setSetting = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  )
  const setSettingTx = db.transaction((key, value) => setSetting.run(key, value))
  const addAllow = db.prepare('INSERT OR IGNORE INTO allows (kind, jid) VALUES (?, ?)')
  const addAllowTx = db.transaction((kind, jid) => addAllow.run(kind, jid))
  const hasAllow = db.prepare('SELECT 1 FROM allows WHERE kind = ? AND jid = ?')
  const removeAllow = db.prepare('DELETE FROM allows WHERE kind = ? AND jid = ?')
  const removeAllowTx = db.transaction((kind, jid) => removeAllow.run(kind, jid))
  const listAllows = db.prepare('SELECT kind, jid FROM allows ORDER BY kind, jid')
  let queue = Promise.resolve()
  function enqueue(fn) {
    const run = queue.then(fn)
    queue = run.catch(() => {})
    return run
  }
  const setBridgeTx = db.transaction((url, key) => {
    setSetting.run(SETTING_BRIDGE_URL, url)
    setSetting.run(SETTING_BRIDGE_KEY, key)
  })
  const addPending = db.prepare('INSERT OR REPLACE INTO muse_pending (id, chat_jid, question, created_at) VALUES (?, ?, ?, ?)')
  const addPendingTx = db.transaction((id, chatJid, question, createdAt) => addPending.run(id, chatJid, question, createdAt))
  const setAckMessage = db.prepare('UPDATE muse_pending SET ack_message_id = ? WHERE id = ?')
  const setAckMessageTx = db.transaction((id, ackMessageId) => setAckMessage.run(ackMessageId, id))
  const listPending = db.prepare('SELECT id, chat_jid AS chatJid, question, created_at AS createdAt, ack_message_id AS ackMessageId FROM muse_pending ORDER BY created_at ASC, rowid ASC')
  const deletePending = db.prepare('DELETE FROM muse_pending WHERE id = ?')
  const deletePendingTx = db.transaction((id) => deletePending.run(id))
  return {
    getFirefoxVersion() {
      return enqueue(() => getSetting.get(SETTING_FIREFOX_VERSION)?.value ?? null)
    },
    setFirefoxVersion(version) {
      return enqueue(() => setSettingTx(SETTING_FIREFOX_VERSION, version))
    },
    getLoginNumber() {
      return enqueue(() => getSetting.get(SETTING_LOGIN_NUMBER)?.value ?? null)
    },
    setLoginNumber(number) {
      return enqueue(() => setSettingTx(SETTING_LOGIN_NUMBER, number))
    },
    getSelfMode() {
      return enqueue(() => getSetting.get(SETTING_SELF_MODE)?.value ?? 'off')
    },
    setSelfMode(mode) {
      return enqueue(() => setSettingTx(SETTING_SELF_MODE, mode))
    },
    addAllow(kind, jid) {
      return enqueue(() => addAllowTx(kind, jid))
    },
    removeAllow(kind, jid) {
      return enqueue(() => removeAllowTx(kind, jid))
    },
    isAllowed(kind, jid) {
      return enqueue(() => hasAllow.get(kind, jid) !== undefined)
    },
    listAllows() {
      return enqueue(() => listAllows.all())
    },
    getBridgeConfig() {
      return enqueue(() => {
        const url = getSetting.get(SETTING_BRIDGE_URL)?.value ?? null
        const key = getSetting.get(SETTING_BRIDGE_KEY)?.value ?? null
        if (!url || !key) return null
        return { url, key }
      })
    },
    setBridgeConfig(url, key) {
      return enqueue(() => setBridgeTx(url, key))
    },
    addPending(id, chatJid, question) {
      return enqueue(() => addPendingTx(id, chatJid, question, new Date().toISOString()))
    },
    setAckMessage(id, ackMessageId) {
      return enqueue(() => setAckMessageTx(id, ackMessageId))
    },
    listPending() {
      return enqueue(() => listPending.all())
    },
    deletePending(id) {
      return enqueue(() => deletePendingTx(id))
    },
    async close() {
      await queue
      try {
        db.pragma('wal_checkpoint(TRUNCATE)')
      } catch {}
      db.close()
    }
  }
}
