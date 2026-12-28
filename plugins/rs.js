import { randomBytes } from 'node:crypto'
import { proto } from 'zapo-js'
import { unwrapMessage } from '../src/message.js'
import { saveStickerReaction, getSavedStickerReactions } from '../src/stickerReactionStore.js'

function quotedSticker(message) {
  const unwrapped = unwrapMessage(message)
  if (!unwrapped) return null
  for (const value of Object.values(unwrapped)) {
    const quoted = value?.contextInfo?.quotedMessage
    if (!quoted) continue
    const inner = unwrapMessage(quoted)
    if (inner?.stickerMessage) return inner.stickerMessage
  }
  return null
}

function quotedContextInfo(message) {
  const unwrapped = unwrapMessage(message)
  if (!unwrapped) return null
  for (const value of Object.values(unwrapped)) {
    if (value?.contextInfo?.quotedMessage) return value.contextInfo
  }
  return null
}

async function reactWithSavedStickers(ctx, countArg) {
  const contextInfo = quotedContextInfo(ctx.event?.message)
  if (!contextInfo?.stanzaId || (countArg && !/^\d+$/.test(countArg))) {
    await ctx.reply('Usage: reply to a sticker with .rs save, then reply to a message with .rs or .rs <1-20>.')
    return
  }
  const ownerKey = ctx.senderJids?.[0] ?? ctx.chatJid
  const stickers = getSavedStickerReactions(ownerKey)
  if (stickers.length === 0) {
    await ctx.reply('No sticker saved. Reply to a sticker with .rs save first.')
    return
  }
  let toSend = stickers
  if (countArg) {
    if (stickers.length !== 1) {
      await ctx.reply('A repeat count only works when exactly one sticker is saved.')
      return
    }
    const count = Number(countArg)
    if (!Number.isInteger(count) || count < 1 || count > 20) {
      await ctx.reply('Repeat count must be between 1 and 20.')
      return
    }
    toSend = Array.from({ length: count }, () => stickers[0])
  }
  try {
    for (const sticker of toSend) {
      await ctx.client.message.send(ctx.chatJid, {
        messageContextInfo: {
          messageSecret: randomBytes(32),
          messageAssociation: {
            associationType: proto.MessageAssociation.AssociationType.STICKER_ANNOTATION,
            parentMessageKey: {
              remoteJid: ctx.chatJid,
              fromMe: Boolean(contextInfo.participant && ctx.senderJids?.includes(contextInfo.participant)),
              id: contextInfo.stanzaId,
              participant: contextInfo.participant
            }
          }
        },
        associatedChildMessage: {
          message: { stickerMessage: sticker }
        }
      }, { additionalAttributes: { type: 'text' } })
    }
  } catch (error) {
    ctx.logger?.warn('sticker react failed', { message: error.message })
    await ctx.reply('Could not react with that sticker (' + error.message + ').')
    return
  }
  await ctx.reply(toSend.length === 1 ? 'Reacted with your saved sticker.' : `Reacted with ${toSend.length} stickers.`)
}

export default {
  name: 'rs',
  description: 'Sticker reactions: reply to a static or animated sticker with .rs save (up to 20), then reply to a message with .rs, or .rs <1-20> to repeat one saved sticker',
  usage: '.rs save (reply to a sticker), then .rs or .rs <1-20> (reply to a message)',
  async execute(ctx) {
    if (ctx.chatJid?.endsWith('@newsletter')) {
      await ctx.reply('This command only works in a group or private chat.')
      return
    }
    const arg = ctx.args.join(' ').trim().toLowerCase()
    if (arg !== 'save') {
      await reactWithSavedStickers(ctx, arg)
      return
    }
    const sticker = quotedSticker(ctx.event?.message)
    if (!sticker) {
      await ctx.reply('Reply to a static or animated sticker with .rs save.')
      return
    }
    const ownerKey = ctx.senderJids?.[0] ?? ctx.chatJid
    const count = saveStickerReaction(ownerKey, sticker)
    if (count === null) {
      await ctx.reply('You already saved 20 stickers, the maximum.')
      return
    }
    await ctx.reply(`Sticker saved (${count}/20). Reply to a message with .rs to react with it.`)
  }
}
