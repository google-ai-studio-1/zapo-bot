import { toUserJid } from 'zapo-js'
import { isNewsletterJid } from './chatSend.js'

export function normalizeJid(jid) {
  return toUserJid(jid)
}

function asList(value) {
  return Array.isArray(value) ? value : [value]
}

export function createAccessChecker(db, getOwnerJids) {
  function isOwner(senderJids) {
    const owners = getOwnerJids()
    return asList(senderJids).some((jid) => jid && owners.has(normalizeJid(jid)))
  }

  async function isAllowedUser(senderJids) {
    for (const jid of asList(senderJids)) {
      if (jid && (await db.isAllowed('user', normalizeJid(jid)))) return true
    }
    return false
  }

  async function canRun(senderJids, chatJid, isGroup) {
    if (isOwner(senderJids)) return true
    if ((await db.getSelfMode()) === 'on') return false
    if (isNewsletterJid(chatJid)) {
      if (await db.isAllowed('channel', normalizeJid(chatJid))) return true
      return isAllowedUser(senderJids)
    }
    if (isGroup) {
      if (await db.isAllowed('group', normalizeJid(chatJid))) return true
      return isAllowedUser(senderJids)
    }
    return isAllowedUser(senderJids)
  }

  return { isOwner, canRun }
}
