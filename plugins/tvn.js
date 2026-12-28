import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileTypeFromFile, supportedMimeTypes } from 'file-type'
import { unwrapMessage } from '../src/message.js'
import { normalizeVoiceNote, waveformFromFile } from '../src/voiceNote.js'
import { resolveChatTarget } from '../src/groupTarget.js'
import { sendToChat } from '../src/chatSend.js'
import { downloadMediaToFile } from '../src/newsletterMedia.js'

const audioMimeTypes = new Set(
  [...supportedMimeTypes].filter((mime) => mime.split('/')[0] === 'audio')
)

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

function findMedia(event) {
  const direct = unwrapMessage(event.message)
  if (direct?.audioMessage) return { kind: 'audio', message: direct.audioMessage, source: direct }
  if (direct?.documentMessage) return { kind: 'document', message: direct.documentMessage, source: direct }
  const quoted = quotedOf(event.message)
  if (!quoted) return null
  if (quoted.audioMessage) return { kind: 'audio', message: quoted.audioMessage, source: quoted }
  if (quoted.documentMessage) return { kind: 'document', message: quoted.documentMessage, source: quoted }
  return { kind: 'other', message: null, source: null }
}

export default {
  name: 'tvn',
  description: 'Convert a voice note or audio file into a WhatsApp voice note: reply to audio with .tvn. Pass a channel JID, a group JID, or a phone number to send the voice note there instead of the current chat.',
  usage: '.tvn [channel/group JID or phone number] (reply to a voice note or audio file)',
  async execute(ctx) {
    if (ctx.args.length > 1) {
      await ctx.reply('Usage: .tvn [channel/group JID or phone number]. Reply to a voice note or audio file.')
      return
    }
    const targetJid = ctx.args.length === 1 ? ctx.args[0] : null
    const target = await resolveChatTarget(ctx, targetJid)
    if (!target) return
    const found = findMedia(ctx.event)
    if (!found || found.kind === 'other') {
      await ctx.reply('Reply to a voice note or audio file with .tvn.')
      return
    }
    const dir = await mkdtemp(join(tmpdir(), 'tvn-'))
    const inputPath = join(dir, 'input')
    const oggPath = join(dir, 'voice.ogg')
    try {
      try {
        await downloadMediaToFile(ctx.client, found.source, inputPath)
      } catch {
        await ctx.reply('Could not download that audio. It may have expired.')
        return
      }
      const detected = await fileTypeFromFile(inputPath)
      if (!detected || !audioMimeTypes.has(detected.mime)) {
        await ctx.reply('That is not audio. Reply to a voice note or audio file with .tvn.')
        return
      }
      let converted
      try {
        converted = await waveformFromFile(inputPath)
        await normalizeVoiceNote(inputPath, oggPath)
      } catch (error) {
        if (error.code === 'ffmpeg-missing') {
          await ctx.reply('ffmpeg is not installed on this phone, and .tvn needs it to convert the audio. Install it with: pkg install ffmpeg')
          return
        }
        if (error.code === 'no-audio') {
          await ctx.reply('That audio has no sound in it, so it cannot be turned into a voice note.')
          return
        }
        ctx.logger?.warn('voice note conversion failed', { message: error.message })
        await ctx.reply('Could not convert that audio to a voice note.')
        return
      }
      await sendToChat(ctx.client, target.targetJid, {
        type: 'audio',
        media: oggPath,
        mimetype: 'audio/ogg; codecs=opus',
        ptt: true,
        seconds: converted.seconds,
        waveform: converted.waveform
      })
      if (target.isOther) {
        await ctx.reply(`Voice note sent to ${target.targetName}.`)
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}
