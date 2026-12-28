import { isGroupJid } from 'zapo-js'
import { extractListSelection, extractText, resolveSenderJid, resolveSenderJids } from './message.js'
import { isNewsletterJid, replyToChat } from './chatSend.js'
import { groupSendBlock, isSendForbiddenError, GROUP_ADMIN_ONLY_MESSAGE } from './sendPermission.js'

export function createRouter({ getClient, db, plugins, pluginsDir, access, getOwnerJid, getOwnerJids, logger, startedAt = 0, contacts = null }) {
  const ignoredStaleIds = new Set()
  const startupSeconds = Math.floor(startedAt / 1000)

  function isStale(event) {
    const id = event?.key?.id
    if (typeof id === 'string' && ignoredStaleIds.has(id)) return 'redelivery'
    const timestamp = event?.timestampSeconds
    if (typeof timestamp !== 'number') return 'no-timestamp'
    return timestamp < startupSeconds ? 'stale' : null
  }
  function buildContext(event) {
    const chatJid = event.key.remoteJid
    const isGroup = isGroupJid(chatJid)
    const ownerJid = getOwnerJid()
    const senderJid = resolveSenderJid(event, ownerJid)
    const senderJids = resolveSenderJids(event, getOwnerJids ? [...getOwnerJids()] : ownerJid)
    return {
      client: getClient(),
      contacts,
      db,
      event,
      args: [],
      chatJid,
      senderJid,
      senderJids,
      isGroup,
      isOwner: access.isOwner(senderJids),
      ownerJid,
      ownerJids: getOwnerJids ? [...getOwnerJids()] : (ownerJid ? [ownerJid] : []),
      plugins,
      pluginsDir,
      logger,
      reply: (text) => replyToChat(getClient(), chatJid, event, text)
    }
  }

  return async function handleMessage(event) {
    try {
      if (contacts && event?.pushName && !event.key?.fromMe) {
        const sender = event.key?.isGroup ? event.key.participant : event.key?.remoteJid
        const alt = event.key?.isGroup ? event.key.participantAlt : event.key?.remoteJidAlt
        if (sender && !sender.endsWith('@g.us') && !sender.endsWith('@newsletter')) {
          const record = { jid: sender, pushName: event.pushName, lastUpdatedMs: Date.now() }
          for (const jid of [sender, alt]) {
            if (jid?.endsWith('@lid')) record.lid = jid
            if (jid?.endsWith('@s.whatsapp.net')) record.phoneNumber = jid.split('@')[0]
          }
          contacts.upsert(record).catch(() => {})
        }
      }
      const text = extractText(event.message)
      const selection = extractListSelection(event.message)
      if (!text?.startsWith('.') && !selection) return
      const parts = selection ? [] : text.trim().split(/\s+/)
      const name = selection ? null : parts[0].slice(1).toLowerCase()
      const plugin = selection ? null : plugins.get(name)
      if (!selection && !plugin) return
      const ctx = buildContext(event)
      if (!(await access.canRun(ctx.senderJids, ctx.chatJid, ctx.isGroup))) return
      const staleReason = isStale(event)
      if (staleReason) {
        const id = event?.key?.id
        if (typeof id === 'string') ignoredStaleIds.add(id)
        const label = text?.split(/\s+/)[0] ?? selection
        logger.info(staleReason === 'redelivery'
          ? `Ignoring redelivery of stale command: ${label}`
          : `Ignoring stale command sent before startup: ${label}`)
        return
      }
      const hasOtherTarget = typeof text === 'string' && text.trim().split(/\s+/).slice(1)
        .some((arg) => arg !== ctx.chatJid && (isGroupJid(arg) || isNewsletterJid(arg)))
      if (ctx.isGroup && !hasOtherTarget) {
        const block = await groupSendBlock(ctx.client, ctx.chatJid, ctx.ownerJids, logger)
        if (block) {
          logger.warn('Command blocked by group send permission', { chatJid: ctx.chatJid, message: block })
          try {
            await replyToChat(getClient(), ctx.chatJid, event, block)
          } catch {}
          return
        }
      }
      if (selection) {
        const owner = selection.startsWith('tt:')
          ? plugins.get('tt')
          : selection.startsWith('sm:')
            ? plugins.get('sm')
            : selection.startsWith('cc:')
              ? plugins.get('cc')
              : selection.startsWith('st:')
                ? plugins.get('st')
            : plugins.get('menu')
        if (owner && typeof owner.handleSelect === 'function') {
          await owner.handleSelect(ctx, selection)
        }
        return
      }
      ctx.args = parts.slice(1)
      await plugin.execute(ctx)
    } catch (error) {
      if (isSendForbiddenError(error)) {
        logger.warn('Command send rejected by WhatsApp with error 420', { message: error.message })
        try {
          await replyToChat(getClient(), event.key.remoteJid, event, GROUP_ADMIN_ONLY_MESSAGE)
        } catch {}
        return
      }
      const detail = error instanceof Error
        ? { name: error.name, message: error.message, stack: error.stack }
        : { type: typeof error, value: String(error) }
      logger.error('Command failed', { err: detail })
      try {
        await replyToChat(getClient(), event.key.remoteJid, event, 'An error occurred while running that command.')
      } catch {}
    }
  }
}
