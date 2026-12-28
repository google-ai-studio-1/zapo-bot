import { isGroupJid } from 'zapo-js'
import { isNewsletterJid } from './chatSend.js'

export const GROUP_ADMIN_ONLY_MESSAGE = 'I cannot send messages in that group. Only admins can send messages there.'
export const GROUP_SUSPENDED_MESSAGE = 'I cannot send messages in that group. The group is suspended.'
export const CHANNEL_ADMIN_ONLY_MESSAGE = 'The bot is not an admin of that channel, so it cannot post there.'

export function isSendForbiddenError(error) {
  if (!error || typeof error !== 'object') return false
  const message = typeof error.message === 'string' ? error.message : ''
  if (error.name === 'MessagePublishNackError' && /(?:^|\s)error=420(?:\s|$)/.test(message)) return true
  return /(?:^|\s)error=420(?:\s|$)/.test(message) && message.includes('negative publish ack')
}

function normalizeJid(jid) {
  if (typeof jid !== 'string' || !jid.includes('@')) return null
  const [user, server] = jid.split('@')
  const bareUser = user.split(':')[0]
  return bareUser && server ? `${bareUser}@${server}` : null
}

function selfJidSet(client, selfJids) {
  const set = new Set()
  for (const jid of selfJids ?? []) {
    const normalized = normalizeJid(jid)
    if (normalized) set.add(normalized)
  }
  try {
    const credentials = client?.getCredentials?.()
    for (const jid of [credentials?.meJid, credentials?.meLid]) {
      const normalized = normalizeJid(jid)
      if (normalized) set.add(normalized)
    }
  } catch {}
  return set
}

function isSelfParticipant(participant, self) {
  for (const jid of [participant?.jid, participant?.lid, participant?.phoneNumber]) {
    const normalized = normalizeJid(jid)
    if (normalized && self.has(normalized)) return true
  }
  return false
}

export async function groupSendBlock(client, groupJid, selfJids, logger) {
  if (!isGroupJid(groupJid) || typeof client?.group?.queryGroupMetadata !== 'function') return null
  let metadata
  try {
    metadata = await client.group.queryGroupMetadata(groupJid)
  } catch (error) {
    logger?.warn('could not load group metadata for send permission check', { message: error.message })
    return null
  }
  if (!metadata) return null
  if (metadata.suspended) return GROUP_SUSPENDED_MESSAGE
  if (!metadata.announce) return null
  const self = selfJidSet(client, selfJids)
  const participant = (metadata.participants ?? []).find((candidate) => isSelfParticipant(candidate, self))
  if (participant?.isAdmin || participant?.isSuperAdmin) return null
  return GROUP_ADMIN_ONLY_MESSAGE
}

export async function channelSendBlock(client, channelJid, logger) {
  if (!isNewsletterJid(channelJid) || typeof client?.newsletter?.fetch !== 'function') return null
  let metadata
  try {
    metadata = await client.newsletter.fetch(channelJid, { fetchViewerMetadata: true })
  } catch (error) {
    logger?.warn('could not load channel metadata for send permission check', { message: error.message })
    return null
  }
  if (!metadata || metadata.viewerRole === 'ADMIN' || metadata.viewerRole === 'OWNER') return null
  return CHANNEL_ADMIN_ONLY_MESSAGE
}

export async function sendBlockFor(client, jid, selfJids, logger) {
  if (isGroupJid(jid)) return groupSendBlock(client, jid, selfJids, logger)
  if (isNewsletterJid(jid)) return channelSendBlock(client, jid, logger)
  return null
}
