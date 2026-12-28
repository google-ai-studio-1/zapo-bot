import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileTypeFromFile } from 'file-type'
import { proto } from 'zapo-js'
import { unwrapMessage } from '../src/message.js'
import { downloadMediaToFile } from '../src/newsletterMedia.js'
import { getAlbumMedia } from '../src/albumMedia.js'
import { remuxMp4 } from '../src/videoRemux.js'

const USAGE = 'Usage: reply to an album of photos/videos with .cm save, then set each card by its number: .cm 1 <card body> [--reply <text>] [--url <text> <link>] [--call <text> <number>] [--copy <text> <code>] [--footer <text>] [--title <text>] [--subtitle <text>], then .cm send <body text>. Add --album to .cm send for an album carousel.'
const sessions = new Map()
const pending = new Map()
const inFlight = new Set()

function sessionKey(ctx) {
  return `${ctx.chatJid}:${ctx.senderJid ?? ''}`
}

function quotedStanzaIdOf(message) {
  const unwrapped = unwrapMessage(message)
  return unwrapped?.extendedTextMessage?.contextInfo?.stanzaId ??
    unwrapped?.imageMessage?.contextInfo?.stanzaId ??
    unwrapped?.videoMessage?.contextInfo?.stanzaId ??
    null
}

function isUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

const OPTION_TOKENS = ['--reply', '--url', '--call', '--copy', '--footer', '--title', '--subtitle']

function readUntilOption(tokens, start) {
  const parts = []
  let i = start
  while (i < tokens.length && !OPTION_TOKENS.includes(tokens[i]) && !tokens[i].startsWith('--')) {
    parts.push(tokens[i])
    i += 1
  }
  return { text: parts.join(' ').trim(), next: i }
}

function readValueLast(tokens, start, isValue) {
  const parts = []
  let i = start
  while (i < tokens.length && !OPTION_TOKENS.includes(tokens[i]) && !tokens[i].startsWith('--') && !isValue(tokens[i])) {
    parts.push(tokens[i])
    i += 1
  }
  return { text: parts.join(' ').trim(), value: tokens[i], next: i + 1 }
}

function parseCard(tokens) {
  const bodyParts = []
  const card = { body: '', footer: undefined, title: undefined, subtitle: undefined, buttons: [] }
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (token === '--reply') {
      const read = readUntilOption(tokens, i + 1)
      if (!read.text) return { error: 'Usage: --reply <text>' }
      card.buttons.push({ name: 'quick_reply', params: { display_text: read.text, id: `cm:${randomUUID()}` } })
      i = read.next - 1
    } else if (token === '--url') {
      const read = readValueLast(tokens, i + 1, isUrl)
      if (!read.text || !read.value) return { error: 'Usage: --url <text> <link>' }
      if (!isUrl(read.value)) return { error: `That is not a link: ${read.value}` }
      card.buttons.push({ name: 'cta_url', params: { display_text: read.text, url: read.value } })
      i = read.next - 1
    } else if (token === '--call') {
      const read = readValueLast(tokens, i + 1, (value) => /^\+?\d+$/.test(value))
      if (!read.text || !read.value) return { error: 'Usage: --call <text> <number>' }
      if (!/^\+?\d+$/.test(read.value)) return { error: `That is not a phone number: ${read.value}` }
      card.buttons.push({ name: 'cta_call', params: { display_text: read.text, phone_number: read.value } })
      i = read.next - 1
    } else if (token === '--copy') {
      const read = readUntilOption(tokens, i + 1)
      const parts = read.text.split(/\s+/).filter(Boolean)
      const code = parts.pop()
      const text = parts.join(' ')
      if (!text || !code) return { error: 'Usage: --copy <text> <code>' }
      card.buttons.push({ name: 'cta_copy', params: { display_text: text, copy_code: code } })
      i = read.next - 1
    } else if (token === '--footer' || token === '--title' || token === '--subtitle') {
      const read = readUntilOption(tokens, i + 1)
      if (!read.text) return { error: `Usage: ${token} <text>` }
      card[token.slice(2)] = read.text
      i = read.next - 1
    } else if (token.startsWith('--')) {
      return { error: `Unknown option: ${token}. Options: --reply, --url, --call, --copy, --footer, --title, --subtitle, --album.` }
    } else {
      bodyParts.push(token)
    }
  }
  card.body = bodyParts.join(' ').trim()
  return { card }
}

function parseSend(args) {
  let album = false
  const bodyParts = []
  for (const token of args) {
    if (token === '--album') album = true
    else if (token.startsWith('--')) return { error: `Unknown option: ${token}. Options: --album.` }
    else bodyParts.push(token)
  }
  return { body: bodyParts.join(' ').trim(), album }
}

function mediaOf(message) {
  const unwrapped = unwrapMessage(message)
  if (!unwrapped) return null
  if (unwrapped.imageMessage) return { kind: 'photo', message: unwrapped.imageMessage, source: unwrapped }
  if (unwrapped.videoMessage) return { kind: 'video', message: unwrapped.videoMessage, source: unwrapped }
  return null
}

function quotedOf(message) {
  const unwrapped = unwrapMessage(message)
  const quoted =
    unwrapped?.extendedTextMessage?.contextInfo?.quotedMessage ??
    unwrapped?.imageMessage?.contextInfo?.quotedMessage ??
    unwrapped?.videoMessage?.contextInfo?.quotedMessage ??
    null
  return quoted ? unwrapMessage(quoted) : null
}

async function uploadCardMedia(ctx, media, dir, index) {
  const filePath = join(dir, `card-${index}`)
  await downloadMediaToFile(ctx.client, media.source, filePath)
  const detected = await fileTypeFromFile(filePath)
  if (!detected) throw new Error('could not detect media type')
  let uploadPath = filePath
  let mimetype = detected.mime
  if (media.kind === 'video') {
    const fastPath = join(dir, `card-${index}.mp4`)
    try {
      await remuxMp4(filePath, fastPath)
      uploadPath = fastPath
      mimetype = 'video/mp4'
    } catch (error) {
      ctx.logger?.warn('cm faststart remux failed, uploading original file', { message: error.message })
    }
  }
  const uploaded = await ctx.client.message.upload(uploadPath, {
    type: media.kind === 'photo' ? 'image' : media.message.gifPlayback ? 'gif' : 'video',
    mimetype
  })
  const base = {
    url: uploaded.url,
    directPath: uploaded.directPath,
    mediaKey: uploaded.mediaKey,
    fileSha256: uploaded.fileSha256,
    fileEncSha256: uploaded.fileEncSha256,
    fileLength: uploaded.fileLength,
    mediaKeyTimestamp: uploaded.mediaKeyTimestamp,
    mimetype: uploaded.mimetype ?? mimetype,
    width: media.message.width,
    height: media.message.height,
    jpegThumbnail: media.message.jpegThumbnail
  }
  if (media.kind === 'photo') return { imageMessage: base }
  return { videoMessage: { ...base, seconds: media.message.seconds, gifPlayback: media.message.gifPlayback } }
}

function buildCard(card, headerMedia) {
  const header = { hasMediaAttachment: true, ...headerMedia }
  if (card.title) header.title = card.title
  if (card.subtitle) header.subtitle = card.subtitle
  const built = { header }
  if (card.body) built.body = { text: card.body }
  if (card.footer) built.footer = { text: card.footer }
  if (card.buttons.length > 0) {
    built.nativeFlowMessage = {
      buttons: card.buttons.map((button) => ({
        name: button.name,
        buttonParamsJson: JSON.stringify(button.params)
      })),
      messageVersion: 1
    }
  }
  return built
}

async function sendCarousel(ctx, session, parsed) {
  const dir = await mkdtemp(join(tmpdir(), 'cm-'))
  try {
    const cards = []
    for (let i = 0; i < session.media.length; i += 1) {
      const headerMedia = await uploadCardMedia(ctx, session.media[i], dir, i)
      cards.push(buildCard(session.cards[i] ?? { body: '', buttons: [] }, headerMedia))
    }
    const interactiveMessage = {
      carouselMessage: {
        cards,
        messageVersion: 1,
        carouselCardType: parsed.album
          ? proto.Message.InteractiveMessage.CarouselMessage.CarouselCardType.ALBUM_IMAGE
          : proto.Message.InteractiveMessage.CarouselMessage.CarouselCardType.HSCROLL_CARDS
      }
    }
    if (parsed.body) interactiveMessage.body = { text: parsed.body }
    await ctx.client.message.send(ctx.chatJid, { interactiveMessage }, {
      quote: ctx.event,
      customNodes: [{
        tag: 'biz',
        attrs: {},
        content: [{
          tag: 'interactive',
          attrs: { type: 'native_flow', v: '1' },
          content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }]
        }]
      }]
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export default {
  name: 'cm',
  description: 'Send a carousel message: reply to an album with .cm save, set each card by number with .cm 1 <card body> and buttons via --reply, --url, --call, --copy, then .cm send <body text>',
  usage: '.cm save (reply to an album), .cm <card number> <card body> [--reply <text>] [--url <text> <link>] [--call <text> <number>] [--copy <text> <code>] [--footer <text>], .cm send <body text>',
  async execute(ctx) {
    if (ctx.chatJid.endsWith('@newsletter')) {
      await ctx.reply('Channels do not support carousel buttons. Use .cm in a chat or group.')
      return
    }
    const text = ctx.args.join(' ').trim()
    if (ctx.args[0]?.toLowerCase() === 'save') {
      const album = getAlbumMedia(ctx.chatJid, quotedStanzaIdOf(ctx.event.message))
      const media = album
        .map((entry) => mediaOf(entry.source))
        .filter(Boolean)
      if (media.length === 0) {
        const single = mediaOf(quotedOf(ctx.event.message)) ?? mediaOf(ctx.event.message)
        if (single) media.push(single)
      }
      if (media.length === 0) {
        await ctx.reply('Reply to an album of photos/videos with .cm save, or reply to one photo/video with .cm save.')
        return
      }
      sessions.set(sessionKey(ctx), { chatJid: ctx.chatJid, media, cards: [] })
      await ctx.reply(`Saved ${media.length} card media, numbered 1 to ${media.length}. Set each card with .cm <number> <card body>, then send with .cm send <body text>.`)
      return
    }
    const session = sessions.get(sessionKey(ctx))
    if (/^\d+$/.test(ctx.args[0] ?? '')) {
      const number = Number(ctx.args[0])
      if (!session || session.media.length === 0) {
        await ctx.reply('No saved card media. Reply to an album of photos/videos with .cm save first.')
        return
      }
      if (number < 1 || number > session.media.length) {
        await ctx.reply(`Card ${number} does not exist. Saved media are numbered 1 to ${session.media.length}.`)
        return
      }
      const parsed = parseCard(ctx.args.slice(1))
      if (parsed.error) {
        await ctx.reply(parsed.error)
        return
      }
      session.cards[number - 1] = parsed.card
      await ctx.reply(`Card ${number} set.`)
      return
    }
    if (ctx.args[0]?.toLowerCase() === 'send') {
      if (!session || session.media.length === 0) {
        await ctx.reply('No saved card media. Reply to an album of photos/videos with .cm save first.')
        return
      }
      const parsed = parseSend(ctx.args.slice(1))
      if (parsed.error) {
        await ctx.reply(parsed.error)
        return
      }
      if (parsed.album && session.media.some((media) => media.kind !== 'photo')) {
        await ctx.reply('Album carousel cards are images only. Remove --album for video cards.')
        return
      }
      try {
        await sendCarousel(ctx, session, parsed)
        sessions.delete(sessionKey(ctx))
      } catch (error) {
        ctx.logger?.warn('cm carousel send failed', { err: error })
        await ctx.reply('Could not send that carousel. Try again in a moment.')
      }
      return
    }
    await ctx.reply(USAGE)
  }
}
