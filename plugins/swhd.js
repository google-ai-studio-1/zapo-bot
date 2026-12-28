import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileTypeFromFile, supportedMimeTypes } from 'file-type'
import { extractQuotedMessage, unwrapMessage } from '../src/message.js'
import { remuxMp4 } from '../src/videoRemux.js'
import { sendToChat } from '../src/chatSend.js'
import { downloadMediaToFile } from '../src/newsletterMedia.js'
import { resolveChatTarget } from '../src/groupTarget.js'

const videoMimeTypes = new Set(
  [...supportedMimeTypes].filter((mime) => mime.split('/')[0] === 'video')
)

function findDocument(event) {
  const direct = unwrapMessage(event.message)
  if (direct?.documentMessage) return { source: direct, document: direct.documentMessage }
  const quoted = extractQuotedMessage(event.message)
  if (quoted?.documentMessage) return { source: quoted, document: quoted.documentMessage }
  return null
}

export default {
  name: 'swhd',
  description: 'Resend a video document without compression, optionally to a channel, group or number by JID',
  usage: '.swhd [channel/group JID or phone number] (reply to a video document, or send a document with .swhd as its caption)',
  async execute(ctx) {
    if (ctx.args.length > 1) {
      await ctx.reply('Usage: .swhd [channel/group JID or phone number]. Reply to a video document, or send a document with .swhd as its caption.')
      return
    }
    const targetArg = ctx.args.length === 1 ? ctx.args[0] : null
    const target = await resolveChatTarget(ctx, targetArg)
    if (!target) return
    const found = findDocument(ctx.event)
    if (!found) {
      await ctx.reply('Reply to a document with .swhd, or send a document with .swhd as its caption.')
      return
    }
    const dir = await mkdtemp(join(tmpdir(), 'swhd-'))
    const filePath = join(dir, 'input')
    try {
      try {
        await downloadMediaToFile(ctx.client, found.source, filePath)
      } catch {
        await ctx.reply('Could not download that document. It may have expired.')
        return
      }
      const detected = await fileTypeFromFile(filePath)
      if (!detected || !videoMimeTypes.has(detected.mime)) {
        await ctx.reply('That document is not a video. Send a document with a video mimetype.')
        return
      }
      let sendPath = filePath
      const fastPath = join(dir, 'faststart.mp4')
      try {
        await remuxMp4(filePath, fastPath)
        sendPath = fastPath
      } catch (error) {
        ctx.logger?.warn('faststart remux failed, sending original file', { message: error.message })
      }
      await sendToChat(
        ctx.client,
        target.targetJid,
        { type: 'video', media: sendPath, mimetype: sendPath === filePath ? detected.mime : 'video/mp4', gifPlayback: false },
        target.isOther ? undefined : { quote: ctx.event }
      )
      if (target.isOther) {
        await ctx.reply(`Video sent to ${target.targetName}.`)
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}
