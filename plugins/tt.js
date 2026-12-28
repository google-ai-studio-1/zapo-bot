import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileTypeFromBuffer, fileTypeFromFile } from 'file-type'
import { proto } from 'zapo-js'
import { sendToChat } from '../src/chatSend.js'
import { remuxMp4 } from '../src/videoRemux.js'
import {
  convertSlideshow,
  downloadToBuffer,
  extractTikTokUrl,
  fetchMusicaldownChoices
} from '../src/musicaldown.js'

const USAGE = 'Usage: .tt <TikTok link>'
const pending = new Map()
const inFlight = new Set()

async function downloadToFile(url, cookie, filePath) {
  const headers = {
    'user-agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    referer: 'https://musicaldown.com/'
  }
  if (cookie) headers.cookie = cookie
  const response = await fetch(url, { headers, redirect: 'follow' })
  if (!response.ok || !response.body) throw new Error(`download failed with status ${response.status}`)
  await pipeline(Readable.fromWeb(response.body), createWriteStream(filePath))
}

async function sendChoice(ctx, result, choice) {
  const url = choice.kind === 'convert-video' ? await convertSlideshow(choice.renderData) : choice.url
  if (choice.kind === 'audio' || choice.kind === 'photo') {
    const { buffer } = await downloadToBuffer(url, result.cookie)
    const detected = await fileTypeFromBuffer(buffer)
  if (choice.kind === 'audio') {
    await sendToChat(
      ctx.client,
      ctx.chatJid,
      { type: 'audio', media: buffer, mimetype: detected?.ext === 'm4a' ? 'audio/mp4' : detected?.mime ?? 'audio/mpeg', ptt: false },
      { quote: ctx.event }
    )
    return
  }
  if (choice.kind === 'photo') {
    await sendToChat(
      ctx.client,
      ctx.chatJid,
      {
        type: 'image',
        media: buffer,
        mimetype: detected?.mime ?? 'image/jpeg'
      },
      { quote: ctx.event }
    )
    return
  }
  }
  const dir = await mkdtemp(join(tmpdir(), 'tt-'))
  try {
    const filePath = join(dir, 'video.mp4')
    await downloadToFile(url, result.cookie, filePath)
    const fileDetected = await fileTypeFromFile(filePath)
    let sendPath = filePath
    const fastPath = join(dir, 'faststart.mp4')
    try {
      await remuxMp4(filePath, fastPath)
      sendPath = fastPath
    } catch (error) {
      ctx.logger?.warn('tt faststart remux failed, sending original file', { message: error.message })
    }
    await sendToChat(
      ctx.client,
      ctx.chatJid,
      {
        type: 'video',
        media: sendPath,
        mimetype: sendPath === filePath ? fileDetected?.mime ?? 'video/mp4' : 'video/mp4',
        gifPlayback: false
      },
      { quote: ctx.event }
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export default {
  name: 'tt',
  description: 'Download a TikTok post by link via musicaldown, pick from its download choices',
  usage: '.tt <TikTok link>',
  async execute(ctx) {
    if (ctx.chatJid.endsWith('@newsletter')) {
      await ctx.reply('Channels do not support download buttons. Use .tt in a chat or group.')
      return
    }
    const url = extractTikTokUrl(ctx.args.join(' '))
    if (!url) {
      await ctx.reply(USAGE)
      return
    }
    let result
    try {
      result = await fetchMusicaldownChoices(url)
    } catch (error) {
      ctx.logger?.warn('tt musicaldown fetch failed', { err: error })
      await ctx.reply('Could not reach the download service for that link. Try again in a moment.')
      return
    }
    if (result.error) {
      ctx.logger?.warn('tt musicaldown returned no choices', {
        error: result.error,
        status: result.status,
        finalUrl: result.finalUrl
      })
      await ctx.reply(
        result.error === 'no-choices'
          ? 'That TikTok post was not found. It may be deleted, private, or region-locked.'
          : 'The download service did not return that post. Try again in a moment.'
      )
      return
    }
    try {
      const choices = [...result.choices, ...result.photos]
      for (const [id, entry] of pending) {
        if (entry.chatJid === ctx.chatJid) pending.delete(id)
      }
      const pendingId = randomUUID()
      pending.set(pendingId, { chatJid: ctx.chatJid, result, choices })
      let photoIndex = 0
      const rows = choices.map((choice, index) => {
        const row = {
          rowId: `tt:${pendingId}:${index}`,
          title: choice.label || choice.event || 'Download'
        }
        if (choice.kind === 'photo') {
          photoIndex += 1
          row.description = `Photo ${photoIndex} of ${result.photos.length}`
        }
        return row
      })
      try {
        await ctx.client.message.send(
          ctx.chatJid,
          {
            listMessage: {
              title: 'TikTok Download',
              description: 'Pick a download option below.',
              buttonText: 'Download Options',
              footerText: 'musicaldown',
              listType: proto.Message.ListMessage.ListType.SINGLE_SELECT,
              sections: [{ title: 'Options', rows }]
            }
          },
          { quote: ctx.event }
        )
      } catch (error) {
        pending.delete(pendingId)
        throw error
      }
    } catch (error) {
      ctx.logger?.warn('tt download or send failed', { err: error })
      await ctx.reply('Could not download that TikTok media. Try again in a moment.')
    }
  },
  async handleSelect(ctx, rowId) {
    const match = rowId.match(/^tt:([0-9a-f-]{36}):(\d+)$/)
    if (!match) return
    const entry = pending.get(match[1])
    const choice = entry?.chatJid === ctx.chatJid ? entry.choices[Number(match[2])] : null
    if (!choice) {
      await ctx.reply('That download option has expired. Send the link again with .tt.')
      return
    }
    if (inFlight.has(rowId)) return
    inFlight.add(rowId)
    try {
      await sendChoice(ctx, entry.result, choice)
    } catch (error) {
      ctx.logger?.warn('tt choice download failed', { err: error, kind: choice.kind })
      await ctx.reply('Could not download that option. Send the link again with .tt.')
    } finally {
      inFlight.delete(rowId)
    }
  }
}
