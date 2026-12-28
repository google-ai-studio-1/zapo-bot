import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileTypeFromFile } from 'file-type'
import { unwrapMessage } from '../src/message.js'
import { downloadMediaToFile } from '../src/newsletterMedia.js'
import { remuxMp4 } from '../src/videoRemux.js'

function isSingleEmoji(value) {
  const graphemes = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)]
  return graphemes.length === 1 && /\p{Extended_Pictographic}/u.test(value)
}

function parseOptions(args) {
  const textParts = []
  let customList = null
  const tagTargets = []
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]
    if (arg === '--customlist') {
      const name = args[i + 1]
      const emoji = args[i + 2]
      if (!name || !emoji) return { error: 'Usage: --customlist <name> <emoji>, for example --customlist Keluarga 🏠.' }
      if (!isSingleEmoji(emoji)) return { error: `Custom list emoji must be exactly one emoji, got: ${emoji}` }
      customList = { name, emoji }
      i += 2
    } else if (arg === '--tag') {
      const rawTarget = args[i + 1]
      if (!rawTarget || !/^(\d+|\d+@(g\.us|s\.whatsapp\.net|lid))$/.test(rawTarget)) return { error: 'Usage: --tag <group JID or phone number>, for example --tag 120363123456789012@g.us or --tag 6281234567890.' }
      tagTargets.push(/^\d+$/.test(rawTarget) ? rawTarget + '@s.whatsapp.net' : rawTarget)
      i += 1
    } else if (arg.startsWith('--')) {
      return { error: `Unknown option: ${arg}. Options: --customlist, --tag.` }
    } else {
      textParts.push(arg)
    }
  }
  return { text: textParts.join(' ').trim(), customList, tagTargets }
}

function statusContextInfo(customList) {
  if (!customList) return undefined
  return {
    statusAudienceMetadata: {
      audienceType: 2,
      listName: customList.name,
      listEmoji: customList.emoji
    }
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
    unwrapped.documentMessage?.contextInfo?.quotedMessage ??
    null
  if (!quoted) return null
  return unwrapMessage(quoted)
}

function findContent(event) {
  const direct = unwrapMessage(event.message)
  const candidates = [quotedOf(event.message), direct]
  for (const candidate of candidates) {
    if (!candidate) continue
    if (candidate.imageMessage) return { kind: 'image', message: candidate.imageMessage, source: candidate }
    if (candidate.videoMessage) return { kind: 'video', message: candidate.videoMessage, source: candidate }
    if (candidate.audioMessage) return { kind: 'audio', message: candidate.audioMessage, source: candidate }
    const candidateText = candidate.extendedTextMessage?.text ?? candidate.conversation
    if (candidateText && !/^\.usw(\s|$)/.test(candidateText.trim())) return { kind: 'text', text: candidateText }
  }
  return null
}

function uploadTypeFor(found) {
  if (found.kind === 'image') return 'image'
  if (found.kind === 'video') return found.message.gifPlayback ? 'gif' : 'video'
  return found.message.ptt ? 'ptt' : 'audio'
}

function buildMediaMessage(found, media, caption, customList) {
  const base = {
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
      waveform: found.message.waveform
    }
  }
}

function statusSendOptions(tagTargets) {
  if (tagTargets.length === 0) return undefined
  return {
    customNodes: [{
      tag: 'meta',
      attrs: {},
      content: [{
        tag: 'mentioned_users',
        attrs: {},
        content: tagTargets.map((jid) => ({ tag: 'to', attrs: { jid } }))
      }]
    }]
  }
}

async function canonicalTagTargets(ctx, tagTargets) {
  const phones = new Set(tagTargets.filter((jid) => jid.endsWith('@s.whatsapp.net')))
  const phoneToLid = new Map()
  if (phones.size > 0 && ctx.client.profile?.getLidsByPhoneNumbers) {
    try {
      const resolved = await ctx.client.profile.getLidsByPhoneNumbers([...phones])
      for (const entry of resolved ?? []) {
        const lid = normalizeUserJid(entry?.lidJid ?? entry?.lid ?? entry?.jid)
        if (!lid?.endsWith('@lid')) continue
        for (const form of [entry?.phoneJid, entry?.queriedJid]) {
          const phone = normalizeUserJid(form)
          if (phone) phoneToLid.set(phone, lid)
        }
      }
    } catch (error) {
      ctx.logger?.warn('could not resolve tag target lids', { message: error.message })
    }
  }
  return [...new Set(tagTargets.map((jid) => phoneToLid.get(jid) ?? jid))]
}

async function sendTagNotices(ctx, statusId, tagTargets) {
  for (const targetJid of tagTargets) {
    const isGroup = targetJid.endsWith('@g.us')
    const inner = {
      message: {
        protocolMessage: {
          key: { remoteJid: 'status@broadcast', fromMe: true, id: statusId },
          type: 25
        }
      }
    }
    await ctx.client.message.send(targetJid, isGroup ? { groupStatusMentionMessage: inner } : { statusMentionMessage: inner }, {
      customNodes: [{ tag: 'meta', attrs: isGroup ? { is_group_status_mention: 'true' } : { is_status_mention: 'true' } }]
    })
  }
}

async function registerCustomList(ctx, customList, recipients) {
  const listId = customList.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || customList.name
  let existing = []
  try {
    const syncResult = await ctx.client.chat.sync({ collections: ['regular_high'] })
    for (const collection of syncResult?.collections ?? []) {
      for (const mutation of collection.mutations ?? []) {
        if (mutation.index === '["status_privacy"]' && mutation.value?.statusPrivacy?.customLists) {
          existing = mutation.value.statusPrivacy.customLists
        }
      }
    }
  } catch {}
  const customLists = existing
    .filter((list) => list.listId !== listId)
    .map((list) => ({
      ...list,
      isSelected: false,
      userJid: [...new Set((list.userJid ?? []).map(normalizeUserJid).filter(Boolean))]
    }))
  customLists.push({
    listId,
    name: customList.name,
    emoji: customList.emoji,
    isSelected: true,
    userJid: recipients
  })
  await ctx.client.chat.set({
    schema: 'StatusPrivacy',
    mode: 4,
    userJid: [],
    customLists
  })
}

function normalizeUserJid(jid) {
  if (typeof jid !== 'string') return null
  const normalized = jid.split('@')[0].split(':')[0] + '@' + jid.split('@')[1]
  if (!normalized.endsWith('@s.whatsapp.net') && !normalized.endsWith('@lid')) return null
  return normalized
}

async function statusRecipients(ctx) {
  const recipients = new Set()
  const phoneOnly = new Set()
  const self = new Set()
  try {
    const credentials = ctx.client.getCredentials?.()
    for (const jid of [credentials?.meJid, credentials?.meLid]) {
      const normalized = normalizeUserJid(jid)
      if (normalized) self.add(normalized)
    }
  } catch {}
  const addCandidate = (lidJid, phoneJid) => {
    const lid = normalizeUserJid(lidJid)
    const phone = normalizeUserJid(phoneJid)
    if (lid?.endsWith('@lid')) {
      if (!self.has(lid)) recipients.add(lid)
      return
    }
    if (phone && !self.has(phone)) phoneOnly.add(phone)
  }
  const groups = await ctx.client.group.queryAllGroups()
  for (const group of groups ?? []) {
    for (const participant of group.participants ?? []) {
      addCandidate(participant.lid ?? participant.jid, participant.phoneNumber ?? participant.jid)
    }
  }
  const senderLids = (ctx.senderJids ?? []).filter((jid) => typeof jid === 'string' && jid.endsWith('@lid'))
  for (const jid of ctx.senderJids ?? []) {
    if (typeof jid !== 'string') continue
    if (jid.endsWith('@lid')) addCandidate(jid, null)
    else if (senderLids.length === 0) addCandidate(null, jid)
  }
  if (phoneOnly.size > 0 && ctx.client.profile?.getLidsByPhoneNumbers) {
    try {
      const resolved = await ctx.client.profile.getLidsByPhoneNumbers([...phoneOnly])
      for (const entry of resolved ?? []) {
        const lid = normalizeUserJid(entry?.lidJid ?? entry?.lid ?? entry?.jid)
        const phone = normalizeUserJid(entry?.phoneJid ?? entry?.phoneNumber ?? entry?.pnJid)
        const queried = normalizeUserJid(entry?.queriedJid)
        if (lid?.endsWith('@lid') && !self.has(lid)) {
          recipients.add(lid)
          if (phone) phoneOnly.delete(phone)
          if (queried) phoneOnly.delete(queried)
        }
      }
    } catch (error) {
      ctx.logger?.warn('could not resolve status recipient lids', { message: error.message })
    }
  }
  for (const phone of phoneOnly) recipients.add(phone)
  return [...recipients]
}

export default {
  name: 'usw',
  description: 'Upload a WhatsApp status: text, or reply to an image, video, voice note, audio or text. Add --customlist <name> <emoji> for a custom audience status with a purple ring.',
  usage: '.usw <text> [--customlist <name> <emoji>] [--tag <group or user JID>] — or reply to media or text with .usw [caption] [--customlist <name> <emoji>] [--tag <group or user JID>]',
  async execute(ctx) {
    const options = parseOptions(ctx.args)
    if (options.error) {
      await ctx.reply(options.error)
      return
    }
    const found = findContent(ctx.event)
    const isMedia = found && found.kind !== 'text'
    const text = options.text || (found?.kind === 'text' ? found.text : '')
    if (!isMedia && !text) {
      await ctx.reply('Usage: .usw <text> — or reply to an image, video, voice note, audio or text with .usw [caption].')
      return
    }
    let recipients
    try {
      recipients = await statusRecipients(ctx)
    } catch (error) {
      ctx.logger?.warn('could not load status recipients', { message: error.message })
      await ctx.reply('Failed to upload status.')
      return
    }
    if (recipients.length === 0) {
      await ctx.reply('Failed to upload status.')
      return
    }
    const tagTargets = await canonicalTagTargets(ctx, options.tagTargets)
    try {
      if (options.customList) await registerCustomList(ctx, options.customList, recipients)
      if (isMedia) {
        const dir = await mkdtemp(join(tmpdir(), 'usw-'))
        const filePath = join(dir, 'input')
        try {
          await downloadMediaToFile(ctx.client, found.source, filePath)
          const detected = await fileTypeFromFile(filePath)
          if (!detected) throw new Error('could not detect media type')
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
          const caption = options.text || found.message.caption || ''
          const published = await ctx.client.status.send({
            content: buildMediaMessage(found, media, caption, options.customList),
            recipients,
            statusSetting: options.customList ? 'customlist' : undefined,
            options: statusSendOptions(tagTargets)
          })
          await sendTagNotices(ctx, published.id, tagTargets)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      } else {
        const published = await ctx.client.status.send({
          content: {
            extendedTextMessage: {
              text,
              contextInfo: statusContextInfo(options.customList)
            }
          },
          recipients,
          statusSetting: options.customList ? 'customlist' : undefined,
          options: statusSendOptions(tagTargets)
        })
        await sendTagNotices(ctx, published.id, tagTargets)
      }
    } catch (error) {
      ctx.logger?.warn('status upload failed', { message: error.message })
      await ctx.reply('Failed to upload status.')
      return
    }
    await ctx.reply('Status uploaded.')
  }
}
