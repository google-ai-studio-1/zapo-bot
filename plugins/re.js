import { extractInviteCode } from '../src/inviteCode.js'

const USAGE = 'React to a message: reply with .re <emoji>, or .re https://whatsapp.com/channel/<code>/<number> <emoji>'

const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' })

function isSingleEmoji(value) {
  if (!value) return false
  const segments = [...segmenter.segment(value)]
  return segments.length === 1 && /\p{Emoji}/u.test(segments[0].segment)
}

function extractPostNumber(text) {
  const token = text.split(/\s+/).find((part) => part.includes('/'))
  if (!token) return null
  let url = null
  try {
    url = new URL(token.startsWith('http') ? token : 'https://' + token)
  } catch {
    return null
  }
  const segment = url.pathname.split('/').find((part) => /^\d+$/.test(part))
  if (!segment) return null
  const number = Number(segment)
  return Number.isSafeInteger(number) && number > 0 ? number : null
}

function quotedContextInfo(message) {
  if (!message || typeof message !== 'object') return null
  for (const value of Object.values(message)) {
    if (value && typeof value === 'object' && value.contextInfo?.quotedMessage) return value.contextInfo
  }
  return null
}

async function reactToQuoted(ctx, emoji) {
  const contextInfo = quotedContextInfo(ctx.event?.message)
  if (!contextInfo?.stanzaId) {
    await ctx.reply(USAGE)
    return
  }
  if (!emoji) {
    await ctx.reply(USAGE)
    return
  }
  if (!isSingleEmoji(emoji)) {
    await ctx.reply('Send only one emoji.')
    return
  }
  try {
    if (ctx.chatJid?.endsWith('@newsletter')) {
      const serverId = Number(contextInfo.stanzaId)
      if (!Number.isSafeInteger(serverId) || serverId <= 0) throw new Error('quoted channel post has no server id')
      await ctx.client.newsletter.react({
        newsletterJid: ctx.chatJid,
        parentMessageServerId: serverId,
        reactionCode: emoji
      })
    } else {
      await ctx.client.message.send(ctx.chatJid, {
        type: 'reaction',
        emoji,
        target: {
          remoteJid: ctx.chatJid,
          fromMe: Boolean(contextInfo.participant && ctx.senderJids?.includes(contextInfo.participant)),
          id: contextInfo.stanzaId,
          participant: contextInfo.participant
        }
      })
    }
  } catch (error) {
    ctx.logger?.warn('react failed', { message: error.message })
    await ctx.reply('Could not react to that message (' + error.message + ').')
    return
  }
  await ctx.reply('Reacted ' + emoji + '.')
}

export default {
  name: 're',
  description: 'React to a message by replying with .re <emoji>, or react to a channel post link with .re <link> <emoji>',
  usage: '.re <emoji> (as a reply) or .re <channel post link> <emoji>',
  async execute(ctx) {
    const text = ctx.args.join(' ')
    const linkToken = ctx.args.find((arg) => arg.includes('/'))
    const emoji = ctx.args.filter((arg) => arg !== linkToken).join('')
    const code = extractInviteCode(text)
    const postNumber = extractPostNumber(text)
    if (!code || !postNumber) {
      await reactToQuoted(ctx, ctx.args.join(''))
      return
    }
    if (!emoji) {
      await ctx.reply(USAGE)
      return
    }
    if (!isSingleEmoji(emoji)) {
      await ctx.reply('Send only one emoji.')
      return
    }
    let info = null
    try {
      info = await ctx.client.newsletter.fetchByInvite(code)
    } catch (error) {
      const message = String(error?.message ?? '')
      if (/404|not.?found|no envelope/i.test(message)) {
        await ctx.reply('That channel link is invalid or expired. Ask the channel admin for a fresh link.')
        return
      }
      ctx.logger?.warn('channel fetch failed', { message: error.message })
      await ctx.reply('Could not look up that channel (' + message + '). Try again.')
      return
    }
    if (!info?.jid) {
      await ctx.reply('That channel link is invalid or expired. Ask the channel admin for a fresh link.')
      return
    }
    try {
      await ctx.client.newsletter.react({
        newsletterJid: info.jid,
        parentMessageServerId: postNumber,
        reactionCode: emoji
      })
    } catch (error) {
      const message = String(error?.message ?? '')
      if (/404|not.?found/i.test(message)) {
        await ctx.reply('That channel post was not found. Check the link and try again.')
        return
      }
      ctx.logger?.warn('channel react failed', { message: error.message })
      await ctx.reply('Could not react to that post (' + message + ').')
      return
    }
    await ctx.reply('Reacted ' + emoji + ' to ' + (info.name ?? info.jid) + '.')
  }
}
