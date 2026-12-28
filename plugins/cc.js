import { createWriteStream, existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { fileTypeFromFile } from 'file-type'
import { randomUUID } from 'node:crypto'
import { proto } from 'zapo-js'
import { exportSettings, exportTemplate, fetchTemplate, parseCookieFile } from '../src/capcut.js'
import { extractQuotedMessage, unwrapMessage } from '../src/message.js'
import { downloadMediaToFile } from '../src/newsletterMedia.js'
import { assignAlbumToSlots, getAlbumMedia } from '../src/albumMedia.js'
import { remuxMp4 } from '../src/videoRemux.js'

const sessions = new Map()
const pendingExports = new Map()

function sessionKey(ctx) {
  return `${ctx.chatJid}:${ctx.senderJid ?? ''}`
}

function mediaOf(message) {
  const unwrapped = unwrapMessage(message)
  if (!unwrapped) return null
  if (unwrapped.imageMessage) return { kind: 'photo', message: unwrapped.imageMessage, source: unwrapped }
  if (unwrapped.videoMessage) return { kind: 'video', message: unwrapped.videoMessage, source: unwrapped }
  const quoted = extractQuotedMessage(message)
  if (quoted?.imageMessage) return { kind: 'photo', message: quoted.imageMessage, source: quoted }
  if (quoted?.videoMessage) return { kind: 'video', message: quoted.videoMessage, source: quoted }
  return null
}

function quotedStanzaIdOf(message) {
  const unwrapped = unwrapMessage(message)
  return unwrapped?.extendedTextMessage?.contextInfo?.stanzaId ??
    unwrapped?.imageMessage?.contextInfo?.stanzaId ??
    unwrapped?.videoMessage?.contextInfo?.stanzaId ??
    null
}

function extensionOf(media) {
  const mime = media.message.mimetype ?? ''
  if (mime.includes('png')) return 'png'
  if (mime.includes('webp')) return 'webp'
  if (mime.includes('quicktime')) return 'mov'
  return media.kind === 'photo' ? 'jpg' : 'mp4'
}

async function sendResultVideo(ctx, url) {
  const dir = await mkdtemp(join(tmpdir(), 'cc-result-'))
  try {
    const filePath = join(dir, 'result.mp4')
    const response = await fetch(url, { redirect: 'follow' })
    if (!response.ok || !response.body) throw new Error(`CapCut result download failed with status ${response.status}`)
    await pipeline(Readable.fromWeb(response.body), createWriteStream(filePath))
    const detected = await fileTypeFromFile(filePath)
    let sendPath = filePath
    const fastPath = join(dir, 'faststart.mp4')
    try {
      await remuxMp4(filePath, fastPath)
      sendPath = fastPath
    } catch (error) {
      ctx.logger?.warn('cc faststart remux failed, sending original file', { message: error.message })
    }
    await ctx.client.message.send(ctx.chatJid, {
      type: 'video',
      media: sendPath,
      mimetype: sendPath === filePath ? detected?.mime ?? 'video/mp4' : 'video/mp4',
      gifPlayback: false
    }, { quote: ctx.event })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function showExportSettings(ctx, session) {
  const pendingId = randomUUID()
  pendingExports.set(pendingId, { chatJid: ctx.chatJid, key: sessionKey(ctx), session })
  const rows = exportSettings(session.template).map((setting) => ({
    rowId: `cc:${pendingId}:${setting.id}`,
    title: setting.label
  }))
  await ctx.client.message.send(ctx.chatJid, {
    listMessage: {
      title: 'CapCut Export',
      description: 'All slots are saved. Pick export settings.',
      buttonText: 'Export Settings',
      footerText: 'CapCut template',
      listType: proto.Message.ListMessage.ListType.SINGLE_SELECT,
      sections: [{ title: 'Settings', rows }]
    }
  }, { quote: ctx.event })
}

export default {
  name: 'cc',
  description: 'Use a CapCut template: send link, save photo/video slots in order, pick export settings',
  usage: '.cc <template link>, then reply media with .cc save <number> or reply to an album with .cc save',
  async execute(ctx) {
    if (ctx.chatJid.endsWith('@newsletter')) {
      await ctx.reply('Channels do not support CapCut template lists. Use .cc in a chat or group.')
      return
    }
    const key = sessionKey(ctx)
    if (ctx.args[0]?.toLowerCase() === 'session') {
      if (!ctx.isOwner) { await ctx.reply('Only the owner can set the CapCut session.'); return }
      const unwrapped = unwrapMessage(ctx.event.message)
      const quoted = extractQuotedMessage(ctx.event.message)
      const doc = unwrapped?.documentMessage ? unwrapped : quoted?.documentMessage ? quoted : null
      if (!doc) { await ctx.reply('Reply to the cookie .txt document with .cc session.'); return }
      const dir = join(process.cwd(), 'data')
      await mkdir(dir, { recursive: true })
      const tmp = join(dir, 'capcut-cookies.tmp')
      await downloadMediaToFile(ctx.client, doc, tmp)
      try {
        const session = parseCookieFile(await readFile(tmp, 'utf8'))
        await writeFile(join(dir, 'capcut-session.json'), JSON.stringify(session), { mode: 0o600 })
        await ctx.reply('CapCut session saved. .cc export can now use your workspace.')
      } catch (error) {
        await ctx.reply(`Could not parse that cookie file: ${error.message}`)
      }
      return
    }
    if (ctx.args[0]?.toLowerCase() === 'save') {
      const session = sessions.get(key)
      if (!session) {
        await ctx.reply('No CapCut template session. Send .cc <template link> first.')
        return
      }
      const slot = ctx.args[1] === undefined ? 1 : Number(ctx.args[1])
      if (!Number.isInteger(slot) || slot < 1 || slot > session.template.slotCount) {
        await ctx.reply(`Slot must be 1-${session.template.slotCount}. Usage: .cc save <number>, or reply to an album with .cc save`)
        return
      }
      const quoted = extractQuotedMessage(ctx.event.message)
      const album = getAlbumMedia(ctx.chatJid, quotedStanzaIdOf(ctx.event.message))
      let mediaList
      let discarded = 0
      if (album.length) {
        const result = assignAlbumToSlots(album, session.template.slots, slot)
        mediaList = result.assigned
        discarded = result.discarded
        if (!mediaList.length) {
          await ctx.reply('That album has no media matching the remaining slot types. Nothing was saved.')
          return
        }
      } else if (quoted?.albumMessage) {
        await ctx.reply('That album was not seen by the bot yet. Send the album again, then reply to it with .cc save.')
        return
      } else {
        if (ctx.args[1] === undefined) {
          await ctx.reply('Reply to an album with .cc save, or reply to one photo/video with .cc save <number>.')
          return
        }
        const media = mediaOf(ctx.event.message)
        if (!media) {
          await ctx.reply('Reply to a photo, video, or album with .cc save, or send media with .cc save <number> as caption.')
          return
        }
        const wanted = session.template.slots[slot - 1]
        if (wanted !== 'any' && wanted !== media.kind) {
          await ctx.reply(`Slot ${slot} needs a ${wanted}, not a ${media.kind}. Nothing was saved.`)
          return
        }
        mediaList = [{ slot, media }]
      }
      const dir = join(process.cwd(), 'data', 'cc', session.id)
      await mkdir(dir, { recursive: true })
      for (const { slot: targetSlot, media } of mediaList) {
        const filePath = join(dir, `slot-${targetSlot}.${extensionOf(media)}`)
        await downloadMediaToFile(ctx.client, media.source, filePath)
        session.saved.set(targetSlot, { kind: media.kind, filePath })
      }
      await writeFile(join(dir, 'session.json'), JSON.stringify({
        template: session.template,
        saved: [...session.saved.entries()].map(([n, v]) => ({ slot: n, ...v }))
      }, null, 2))
      const missing = []
      for (let n = 1; n <= session.template.slotCount; n++) {
        if (!session.saved.has(n)) missing.push(n)
      }
      const savedLabel = mediaList.length === 1 && !album.length
        ? `Saved slot ${slot} (${mediaList[0].media.kind}, original file, no recompression).`
        : `Saved album in order to slots ${mediaList.map((item) => item.slot).join(', ')} (original files, no recompression).`
      const discardedLabel = discarded ? ` ${discarded} album media discarded (wrong type or extra).` : ''
      if (missing.length) {
        await ctx.reply(`${savedLabel}${discardedLabel} Still needed: ${missing.join(', ')}.`)
        return
      }
      if (discarded) await ctx.reply(`${savedLabel}${discardedLabel}`)
      await showExportSettings(ctx, session)
      return
    }
    const templateId = ctx.args.join(' ')
    if (!templateId) {
      await ctx.reply('Usage: .cc <CapCut template link>')
      return
    }
    let template
    try {
      template = await fetchTemplate(templateId)
    } catch (error) {
      ctx.logger?.warn('cc template fetch failed', { err: error, templateId })
      await ctx.reply(`Could not read that CapCut template: ${error.message}`)
      return
    }
    const session = { id: randomUUID(), template, saved: new Map() }
    sessions.set(key, session)
    const kinds = template.slots.map((kind, i) => `${i + 1}. ${kind}`).join('\n')
    await ctx.reply(
      `Template${template.title ? ` "${template.title}"` : ''} needs ${template.slotCount} media slot(s):\n${kinds}\n` +
      'Reply to each photo/video with .cc save <number> to set its order, or reply to an album with .cc save to fill slots in album order (extra media discarded). Original files are kept uncompressed.'
    )
  },
  async handleSelect(ctx, rowId) {
    const match = rowId.match(/^cc:([0-9a-f-]{36}):(.+)$/)
    if (!match) return
    const entry = pendingExports.get(match[1])
    if (!entry || entry.chatJid !== ctx.chatJid) {
      await ctx.reply('That export option has expired. Send the template link again with .cc.')
      return
    }
    if (entry.exporting) {
      await ctx.reply('CapCut export is already running. Wait for the video, do not tap another setting.')
      return
    }
    entry.exporting = true
    const sessionFile = join(process.cwd(), 'data', 'capcut-session.json')
    if (!existsSync(sessionFile)) {
      entry.exporting = false
      await ctx.reply(
        'All slots are saved in order, but CapCut export needs your CapCut web session on the bot phone first: ' +
        'reply to your exported cookie .txt with .cc session (owner only).'
      )
      return
    }
    let capcutSession
    try {
      capcutSession = JSON.parse(readFileSync(sessionFile, 'utf8'))
    } catch {
      entry.exporting = false
      await ctx.reply('data/capcut-session.json is not valid JSON.')
      return
    }
    const setting = exportSettings(entry.session.template).find((item) => item.id === match[2])
    try {
      await ctx.reply('Exporting with CapCut, uploading original files uncompressed. This can take minutes on mobile data.')
      const savedFiles = [...entry.session.saved.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v)
      let lastStage = ''
      const onProgress = (label) => {
        const stage = label.startsWith('Uploading ') ? 'uploading'
          : label.startsWith('Draft save') ? 'draft'
          : label.startsWith('Render status') ? label
          : label
        if (stage === lastStage) return
        lastStage = stage
        const text = stage === 'uploading' ? 'Uploading template materials to CapCut...'
          : stage === 'draft' ? 'Draft saved on CapCut, starting render...'
          : label.startsWith('Cleaning') ? 'Cleaning CapCut workspace in the background...'
          : label.startsWith('Workspace cleaned') ? 'CapCut workspace cleaned.'
          : label.startsWith('Workspace cleanup') ? label
          : `CapCut render ${label.replace('Render status ', 'status ')}...`
        ctx.reply(text).catch(() => {})
      }
      const { url, cleanup } = await exportTemplate({ template: entry.session.template, savedFiles, setting, session: capcutSession, onProgress })
      try {
        await sendResultVideo(ctx, url)
      } finally {
        cleanup().catch(() => {})
      }
      pendingExports.delete(match[1])
    } catch (error) {
      entry.exporting = false
      ctx.logger?.warn('cc export failed', { err: error })
      await ctx.reply(`CapCut export failed: ${error.message}. Tap an export setting again to retry.`)
    }
  }
}
