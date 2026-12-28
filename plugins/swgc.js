import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileTypeFromFile } from 'file-type'
import { remuxMp4 } from '../src/videoRemux.js'
import { takeLayoutPhotos } from '../src/layoutPhotos.js'
import { composeLayout, TEMPLATES, CANVAS_WIDTH, CANVAS_HEIGHT } from '../src/layoutCollage.js'
import { unwrapMessage } from '../src/message.js'
import { extractGroupJidArg, resolveTargetGroup } from '../src/groupTarget.js'
import { downloadMediaToFile } from '../src/newsletterMedia.js'

const namedColors = {
  red: '#E53935',
  pink: '#EC407A',
  purple: '#8E24AA',
  blue: '#1E88E5',
  teal: '#00897B',
  green: '#43A047',
  lime: '#7CB342',
  yellow: '#FDD835',
  orange: '#FB8C00',
  brown: '#6D4C41',
  grey: '#757575',
  black: '#000000',
  white: '#FFFFFF'
}

const fonts = {
  system: 0,
  text: 1,
  script: 2,
  bold: 6,
  breeze: 7,
  calistoga: 8,
  exo: 9,
  courier: 10
}

const defaultBackground = '#128C7E'
const defaultTextColor = '#FFFFFF'

function parseColor(raw) {
  const value = namedColors[raw.toLowerCase()] ?? raw
  const hex = value.replace(/^#/, '')
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return null
  return ((0xff << 24) | parseInt(hex, 16)) >>> 0
}

function parseFont(raw) {
  const key = raw.toLowerCase()
  if (key in fonts) return fonts[key]
  const numeric = Number(raw)
  if (Number.isInteger(numeric) && Object.values(fonts).includes(numeric)) return numeric
  return null
}

const templateHelp = TEMPLATES.map((template, i) => `${i + 1} (${template.cells.length} photos)`).join(', ')

function isSingleEmoji(value) {
  const graphemes = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)]
  return graphemes.length === 1 && /\p{Extended_Pictographic}/u.test(value)
}

function parseOptions(args) {
  const textParts = []
  let backgroundArgb = parseColor(defaultBackground)
  let textArgb = parseColor(defaultTextColor)
  let font = fonts.system
  let layout = false
  let grid = 1
  let customList = null
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]
    if (arg === '--layout') {
      layout = true
    } else if (arg === '--customlist') {
      const name = args[i + 1]
      const emoji = args[i + 2]
      if (!name || !emoji) return { error: 'Usage: --customlist <name> <emoji>, for example --customlist Keluarga 🏠.' }
      if (!isSingleEmoji(emoji)) return { error: `Custom list emoji must be exactly one emoji, got: ${emoji}` }
      customList = { name, emoji }
      i += 2
    } else if (arg === '--grid' || arg === 'grid') {
      const value = args[i + 1]
      if (!value) return { error: 'Missing value for --grid.' }
      const parsed = Number(value)
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > TEMPLATES.length) {
        return { error: `Unknown layout: ${value}. Layouts: ${templateHelp}.` }
      }
      grid = parsed
      i += 1
    } else if (arg === '--bg' || arg === '--color' || arg === '--font') {
      const value = args[i + 1]
      if (!value) return { error: `Missing value for ${arg}.` }
      if (arg === '--font') {
        const parsed = parseFont(value)
        if (parsed === null) {
          return { error: `Unknown font: ${value}. Fonts: ${Object.keys(fonts).join(', ')}.` }
        }
        font = parsed
      } else {
        const parsed = parseColor(value)
        if (parsed === null) {
          return { error: `Unknown color: ${value}. Use #RRGGBB or one of: ${Object.keys(namedColors).join(', ')}.` }
        }
        if (arg === '--bg') backgroundArgb = parsed
        else textArgb = parsed
      }
      i += 1
    } else if (arg.startsWith('--')) {
      return { error: `Unknown option: ${arg}. Options: --bg, --color, --font, --layout, --grid, --customlist.` }
    } else {
      textParts.push(arg)
    }
  }
  return { text: textParts.join(' ').trim(), backgroundArgb, textArgb, font, layout, grid, customList }
}

function statusContextInfo(customList) {
  if (!customList) return { isGroupStatus: true }
  return {
    isGroupStatus: true,
    statusAudienceMetadata: {
      audienceType: 2,
      listName: customList.name,
      listEmoji: customList.emoji
    }
  }
}


function statusSendOptions(customList) {
  if (!customList) return undefined
  return {
    customNodes: [
      { tag: 'meta', attrs: { is_group_status: 'true' } }
    ]
  }
}

function quotedOf(message) {
  const unwrapped = unwrapMessage(message)
  if (!unwrapped) return null
  const quoted =
    unwrapped.extendedTextMessage?.contextInfo?.quotedMessage ??
    unwrapped.imageMessage?.contextInfo?.quotedMessage ??
    unwrapped.videoMessage?.contextInfo?.quotedMessage ??
    unwrapped.audioMessage?.contextInfo?.quotedMessage ??
    null
  if (!quoted) return null
  return unwrapMessage(quoted)
}

function findMedia(event) {
  const direct = unwrapMessage(event.message)
  if (direct?.albumMessage) return { kind: 'album', message: direct.albumMessage, source: direct }
  if (direct?.imageMessage) return { kind: 'image', message: direct.imageMessage, source: direct }
  if (direct?.videoMessage) return { kind: 'video', message: direct.videoMessage, source: direct }
  if (direct?.audioMessage) return { kind: 'audio', message: direct.audioMessage, source: direct }
  const quoted = quotedOf(event.message)
  if (!quoted) return null
  if (quoted.albumMessage) return { kind: 'album', message: quoted.albumMessage, source: quoted }
  if (quoted.imageMessage) return { kind: 'image', message: quoted.imageMessage, source: quoted }
  if (quoted.videoMessage) return { kind: 'video', message: quoted.videoMessage, source: quoted }
  if (quoted.audioMessage) return { kind: 'audio', message: quoted.audioMessage, source: quoted }
  return { kind: 'other', message: null, source: null }
}

function uploadTypeFor(found) {
  if (found.kind === 'image') return 'image'
  if (found.kind === 'video') return found.message.gifPlayback ? 'gif' : 'video'
  return found.message.ptt ? 'ptt' : 'audio'
}

function mediaBase(media, customList) {
  return {
    url: media.url,
    directPath: media.directPath,
    mediaKey: media.mediaKey,
    fileSha256: media.fileSha256,
    fileEncSha256: media.fileEncSha256,
    fileLength: media.fileLength,
    mediaKeyTimestamp: media.mediaKeyTimestamp,
    mimetype: media.mimetype,
    contextInfo: statusContextInfo(customList)
  }
}

function buildMediaMessage(found, media, caption, backgroundArgb, customList) {
  const base = mediaBase(media, customList)
  if (found.kind === 'image') {
    return {
      imageMessage: {
        ...base,
        width: found.message.width,
        height: found.message.height,
        caption: caption || undefined,
        jpegThumbnail: found.message.jpegThumbnail
      }
    }
  }
  if (found.kind === 'video') {
    return {
      videoMessage: {
        ...base,
        width: found.message.width,
        height: found.message.height,
        seconds: found.message.seconds,
        gifPlayback: found.message.gifPlayback,
        caption: caption || undefined,
        jpegThumbnail: found.message.jpegThumbnail
      }
    }
  }
  return {
    audioMessage: {
      ...base,
      seconds: found.message.seconds,
      ptt: found.message.ptt,
      waveform: found.message.waveform,
      backgroundArgb
    }
  }
}

async function sendMediaStatus(ctx, found, caption, backgroundArgb, target, customList) {
  const dir = await mkdtemp(join(tmpdir(), 'swgc-'))
  const filePath = join(dir, 'input')
  try {
    try {
      await downloadMediaToFile(ctx.client, found.source, filePath)
    } catch {
      await ctx.reply('Could not download that media. It may have expired.')
      return
    }
    const detected = await fileTypeFromFile(filePath)
    if (!detected) {
      await ctx.reply('Could not detect that media type.')
      return
    }
    let uploadPath = filePath
    if (found.kind === 'video') {
      const fastPath = join(dir, 'remuxed.mp4')
      try {
        await remuxMp4(filePath, fastPath)
        uploadPath = fastPath
      } catch (error) {
        ctx.logger?.warn('ffmpeg remux failed, uploading original file', { message: error.message })
      }
    }
    const media = await ctx.client.message.upload(uploadPath, {
      type: uploadTypeFor(found),
      mimetype: uploadPath === filePath ? detected.mime : 'video/mp4'
    })
    const inner = buildMediaMessage(found, media, caption, backgroundArgb, customList)
    await ctx.client.message.send(target.targetJid, { groupStatusMessageV2: { message: inner } }, statusSendOptions(customList))
    await ctx.reply(target.isOther ? `Group status posted to ${target.targetName}.` : 'Group status posted.')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function sendLayoutStatus(ctx, caption, grid, target, customList) {
  const template = TEMPLATES[grid - 1]
  const needed = template.cells.length
  const quotedStanzaId =
    ctx.event.message?.extendedTextMessage?.contextInfo?.stanzaId ??
    ctx.event.message?.imageMessage?.contextInfo?.stanzaId ??
    null
  const photoEvents = takeLayoutPhotos(target.targetJid, quotedStanzaId)
  if (photoEvents.length < needed) {
    if (target.isOther) {
      await ctx.reply(`Layout ${grid} needs ${needed} photos in ${target.targetName}. Send ${needed} photos at once there, then reply to one of them with .swgc --layout --grid ${grid}.`)
    } else {
      await ctx.reply(`Layout ${grid} needs ${needed} photos. Send ${needed} photos at once, then reply to one of them with .swgc --layout --grid ${grid}.`)
    }
    return
  }
  const chosen = photoEvents.slice(0, needed)
  const dir = await mkdtemp(join(tmpdir(), 'swgc-layout-'))
  try {
    const photoPaths = []
    for (let i = 0; i < chosen.length; i += 1) {
      const filePath = join(dir, `photo-${i}`)
      try {
        await downloadMediaToFile(ctx.client, chosen[i].content, filePath)
      } catch {
        await ctx.reply('Could not download that media. It may have expired.')
        return
      }
      const detected = await fileTypeFromFile(filePath)
      if (!detected || !detected.mime.startsWith('image/')) {
        await ctx.reply('That layout needs photos. Send the photos at once, then reply to one of them with .swgc --layout.')
        return
      }
      photoPaths.push(filePath)
    }
    const collagePath = join(dir, 'collage.jpg')
    try {
      await composeLayout(photoPaths, grid - 1, collagePath)
    } catch (error) {
      if (error.code === 'ffmpeg-missing') {
        await ctx.reply('ffmpeg is not installed on this phone, and .swgc --layout needs it to compose the collage. Install it with: pkg install ffmpeg')
        return
      }
      ctx.logger?.warn('layout compose failed', { message: error.message })
      await ctx.reply('Could not compose the layout from those photos.')
      return
    }
    const media = await ctx.client.message.upload(collagePath, { type: 'image', mimetype: 'image/jpeg' })
    const inner = buildMediaMessage(
      { kind: 'image', message: { width: CANVAS_WIDTH, height: CANVAS_HEIGHT } },
      media,
      caption,
      parseColor(defaultBackground),
      customList
    )
    await ctx.client.message.send(target.targetJid, { groupStatusMessageV2: { message: inner } }, statusSendOptions(customList))
    await ctx.reply(target.isOther ? `Layout posted to ${target.targetName}.` : 'Layout posted.')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export default {
  name: 'swgc',
  description: 'Post a status to this group: text, reply to an image, video, voice note or audio, or reply to a photo with --layout for a photo collage layout. Add --customlist <name> <emoji> to post it as a custom audience status with a purple ring. Pass a group JID to post to another group the bot joined.',
  usage: '.swgc [<group JID>] <text> [--bg <color>] [--font <name>] [--color <color>] [--layout [--grid <1-6>]] [--customlist <name> <emoji>]',
  async execute(ctx) {
    const { targetJid, rest } = extractGroupJidArg(ctx.args)
    const options = parseOptions(rest)
    if (options.error) {
      await ctx.reply(options.error)
      return
    }
    const target = await resolveTargetGroup(ctx, targetJid, true)
    if (!target) return
    const found = findMedia(ctx.event)
    if (options.layout) {
      if (found && found.kind !== 'image' && found.kind !== 'album') {
        await ctx.reply('Layout works with photos. Reply to a photo with .swgc --layout.')
        return
      }
      await sendLayoutStatus(ctx, options.text, options.grid, target, options.customList)
      return
    }
    if (found?.kind === 'album') {
      await ctx.reply('That is an album of photos. Reply to one photo with .swgc, or use .swgc --layout for the whole album.')
      return
    }
    if (found?.kind === 'other') {
      await ctx.reply('Reply to an image, video, voice note or audio with .swgc, or send .swgc with text.')
      return
    }
    if (found) {
      await sendMediaStatus(ctx, found, options.text, options.backgroundArgb, target, options.customList)
      return
    }
    if (!options.text) {
      await ctx.reply('Usage: .swgc <text> [--bg <color>] [--font <name>] [--color <color>] — or reply to an image, video, voice note or audio with .swgc [caption].')
      return
    }
    await ctx.client.message.send(target.targetJid, {
      groupStatusMessageV2: {
        message: {
          extendedTextMessage: {
            text: options.text,
            textArgb: options.textArgb,
            backgroundArgb: options.backgroundArgb,
            font: options.font,
            contextInfo: statusContextInfo(options.customList)
          }
        }
      }
    }, statusSendOptions(options.customList))
    await ctx.reply(target.isOther ? `Group status posted to ${target.targetName}.` : 'Group status posted.')
  }
}
