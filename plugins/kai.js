import { createWriteStream } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileTypeFromFile } from 'file-type'
import { sendToChat } from '../src/chatSend.js'
import { discoverKoso, formatScan, scanSite } from '../src/koso.js'

const USAGE = 'Usage: .kai <url>'

async function downloadScreenshot(config, scan, dir) {
  const shot = scan.events.find((event) => event?.type === 'screenshot' && event.src)
  if (!shot) return null
  const filePath = join(dir, 'screenshot')
  let mimetype = null
  if (typeof shot.src === 'string' && shot.src.startsWith('data:')) {
    const match = shot.src.match(/^data:([^;,]+)?(;base64)?,([\s\S]*)$/)
    if (!match) throw new Error('koso screenshot data URI could not be read')
    mimetype = match[1] ?? null
    await writeFile(
      filePath,
      match[2] ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]))
    )
  } else {
    const response = await fetch(new URL(shot.src, config.origin).toString())
    if (!response.ok || !response.body) {
      throw new Error(`koso screenshot download failed with status ${response.status}`)
    }
    mimetype = response.headers.get('content-type')?.split(';')[0] ?? null
    await pipeline(Readable.fromWeb(response.body), createWriteStream(filePath))
  }
  const detected = await fileTypeFromFile(filePath)
  return { filePath, mimetype: detected?.mime ?? mimetype ?? 'image/jpeg' }
}

export default {
  name: 'kai',
  description: 'Detect AI slop on a web page via the Koso AI Slop Detector, full API response in one message',
  usage: '.kai <url>',
  async execute(ctx) {
    const site = ctx.args.join(' ').trim()
    if (!site) {
      await ctx.reply(USAGE)
      return
    }
    let config
    try {
      config = await discoverKoso()
    } catch (error) {
      ctx.logger?.warn('kai discovery failed', { err: error })
      await ctx.reply(`Could not read the Koso AI Slop Detector right now: ${error.message}`)
      return
    }
    let scan
    try {
      scan = await scanSite(config, site)
    } catch (error) {
      ctx.logger?.warn('kai scan failed', { err: error })
      await ctx.reply(`Koso scan failed: ${error.message}`)
      return
    }
    if (scan.events.length === 0) {
      const code = scan.code ? ` (${scan.code})` : ''
      const login =
        scan.code === 'login_required'
          ? `\nSign in at ${config.entryUrl} first, then send .kai again.`
          : ''
      await ctx.reply(`${scan.error}${code}${login}`)
      return
    }
    let text = formatScan(config, site, scan)
    if (!scan.result && !scan.error) {
      text += '\nThe scan was interrupted before a result. Send .kai again.'
    }
    const dir = await mkdtemp(join(tmpdir(), 'kai-'))
    try {
      let screenshot = null
      try {
        screenshot = await downloadScreenshot(config, scan, dir)
      } catch (error) {
        ctx.logger?.warn('kai screenshot download failed', { err: error })
        text += `\nCould not download the scan screenshot: ${error.message}`
      }
      if (screenshot) {
        await sendToChat(
          ctx.client,
          ctx.chatJid,
          { type: 'image', media: screenshot.filePath, mimetype: screenshot.mimetype, caption: text },
          { quote: ctx.event }
        )
      } else {
        await sendToChat(ctx.client, ctx.chatJid, text, { quote: ctx.event })
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}
