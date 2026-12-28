import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileTypeFromFile } from 'file-type'
import { proto } from 'zapo-js'
import { sendToChat } from '../src/chatSend.js'
import {
  captureScreenshot,
  downloadCapture,
  fetchCaptureChoices
} from '../src/screenshotmachine.js'

const USAGE = 'Usage: .sm <url>'
const pending = new Map()
const inFlight = new Set()

async function sendChoice(ctx, entry, choice) {
  const result = await captureScreenshot(entry.url, choice)
  if (result.error) {
    ctx.logger?.warn('sm capture failed', { error: result.error, message: result.message })
    await ctx.reply(
      result.message
        ? `Screenshotmachine could not capture that URL: ${result.message}`
        : 'Screenshotmachine could not capture that URL. Try again in a moment.'
    )
    return
  }
  const dir = await mkdtemp(join(tmpdir(), 'sm-'))
  try {
    const filePath = join(dir, choice.kind === 'pdf' ? 'capture.pdf' : 'capture.jpg')
    const response = await downloadCapture(result.link, result.cookie)
    await pipeline(Readable.fromWeb(response.body), createWriteStream(filePath))
    const detected = await fileTypeFromFile(filePath)
    if (choice.kind === 'pdf') {
      await sendToChat(
        ctx.client,
        ctx.chatJid,
        {
          type: 'document',
          media: filePath,
          mimetype: detected?.mime ?? 'application/pdf',
          fileName: 'screenshot.pdf'
        },
        { quote: ctx.event }
      )
      return
    }
    await sendToChat(
      ctx.client,
      ctx.chatJid,
      { type: 'image', media: filePath, mimetype: detected?.mime ?? 'image/jpeg' },
      { quote: ctx.event }
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export default {
  name: 'sm',
  description: 'Capture a website screenshot or PDF via screenshotmachine, pick from its options',
  usage: '.sm <url>',
  async execute(ctx) {
    if (ctx.chatJid.endsWith('@newsletter')) {
      await ctx.reply('Channels do not support option buttons. Use .sm in a chat or group.')
      return
    }
    const url = ctx.args.find((arg) => arg.length > 0)
    if (!url) {
      await ctx.reply(USAGE)
      return
    }
    let result
    try {
      result = await fetchCaptureChoices()
    } catch (error) {
      ctx.logger?.warn('sm choices fetch failed', { err: error })
      await ctx.reply('Could not reach screenshotmachine. Try again in a moment.')
      return
    }
    if (result.error) {
      ctx.logger?.warn('sm choices unavailable', { error: result.error, status: result.status })
      await ctx.reply('Screenshotmachine did not return its capture options. Try again in a moment.')
      return
    }
    try {
      for (const [id, entry] of pending) {
        if (entry.chatJid === ctx.chatJid) pending.delete(id)
      }
      const pendingId = randomUUID()
      pending.set(pendingId, { chatJid: ctx.chatJid, url, choices: result.choices })
      const sections = []
      for (const [kind, title] of [['screenshot', 'Screenshot'], ['pdf', 'PDF']]) {
        const rows = result.choices
          .map((choice, index) => ({ choice, index }))
          .filter(({ choice }) => choice.kind === kind)
          .map(({ choice, index }) => ({
            rowId: `sm:${pendingId}:${index}`,
            title: choice.label
          }))
        if (rows.length > 0) sections.push({ title, rows })
      }
      try {
        await ctx.client.message.send(
          ctx.chatJid,
          {
            listMessage: {
              title: 'Screenshotmachine',
              description: 'Pick a capture option below.',
              buttonText: 'Capture Options',
              footerText: 'screenshotmachine.com',
              listType: proto.Message.ListMessage.ListType.SINGLE_SELECT,
              sections
            }
          },
          { quote: ctx.event }
        )
      } catch (error) {
        pending.delete(pendingId)
        throw error
      }
    } catch (error) {
      ctx.logger?.warn('sm list send failed', { err: error })
      await ctx.reply('Could not send the capture options. Try again in a moment.')
    }
  },
  async handleSelect(ctx, rowId) {
    const match = rowId.match(/^sm:([0-9a-f-]{36}):(\d+)$/)
    if (!match) return
    const entry = pending.get(match[1])
    const choice = entry?.chatJid === ctx.chatJid ? entry.choices[Number(match[2])] : null
    if (!choice) {
      await ctx.reply('That capture option has expired. Send the URL again with .sm.')
      return
    }
    if (inFlight.has(rowId)) return
    inFlight.add(rowId)
    try {
      await sendChoice(ctx, entry, choice)
    } catch (error) {
      ctx.logger?.warn('sm choice capture failed', { err: error, kind: choice.kind })
      await ctx.reply('Could not capture that URL. Send it again with .sm.')
    } finally {
      inFlight.delete(rowId)
    }
  }
}
