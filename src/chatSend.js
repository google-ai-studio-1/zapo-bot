export function isNewsletterJid(jid) {
  return typeof jid === 'string' && jid.endsWith('@newsletter')
}

export async function sendToChat(client, chatJid, content, options) {
  if (isNewsletterJid(chatJid)) {
    const newsletterOptions = {}
    if (options?.contextInfo) newsletterOptions.contextInfo = options.contextInfo
    return client.newsletter.send(chatJid, content, newsletterOptions)
  }
  return client.message.send(chatJid, content, options)
}

export async function replyToChat(client, chatJid, event, text) {
  if (isNewsletterJid(chatJid)) return client.newsletter.send(chatJid, text)
  return client.message.send(chatJid, text, { quote: event })
}

export async function editChatMessage(client, chatJid, messageId, text, participant) {
  if (isNewsletterJid(chatJid)) return client.newsletter.editMessage(chatJid, messageId, text)
  const editKey = { id: messageId }
  if (participant) editKey.participant = participant
  return client.message.send(chatJid, text, { editKey })
}
