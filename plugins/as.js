import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileTypeFromFile, supportedMimeTypes } from 'file-type'
import { convertImageToStaticSticker, convertToAudioSticker, extractSavedAudio } from '../src/audioSticker.js'
import { hasSavedAudio, saveAudio, takeAudio } from '../src/savedAudio.js'
import { unwrapMessage } from '../src/message.js'
import { isNewsletterJid } from '../src/chatSend.js'
import { downloadMediaToFile, uploadNewsletterMedia } from '../src/newsletterMedia.js'

const videoMimeTypes = new Set(
  [...supportedMimeTypes].filter((mime) => mime.split('/')[0] === 'video')
)
const audioMimeTypes = new Set(
  [...supportedMimeTypes].filter((mime) => mime.split('/')[0] === 'audio')
)
const imageMimeTypes = new Set(
  [...supportedMimeTypes].filter((mime) => mime.split('/')[0] === 'image')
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
  if (direct?.videoMessage) return { kind: 'video', message: direct.videoMessage, source: direct }
  if (direct?.imageMessage) return { kind: 'image', message: direct.imageMessage, source: direct }
  if (direct?.audioMessage) return { kind: 'audio', message: direct.audioMessage, source: direct }
  if (direct?.documentMessage) return { kind: 'document', message: direct.documentMessage, source: direct }
  const quoted = quotedOf(event.message)
  if (!quoted) return null
  if (quoted.videoMessage) return { kind: 'video', message: quoted.videoMessage, source: quoted }
  if (quoted.imageMessage) return { kind: 'image', message: quoted.imageMessage, source: quoted }
  if (quoted.audioMessage) return { kind: 'audio', message: quoted.audioMessage, source: quoted }
  if (quoted.documentMessage) return { kind: 'document', message: quoted.documentMessage, source: quoted }
  return { kind: 'other', message: null, source: null }
}

async function sendAudioSticker(ctx, { webpPath, oggPath, seconds, firstFrameLength, isAnimated }) {
  if (isNewsletterJid(ctx.chatJid)) {
    const audio = await uploadNewsletterMedia(
      ctx.client,
      oggPath,
      '/newsletter/newsletter-ptt',
      'audio/ogg; codecs=opus'
    )
    const sticker = {
      type: 'sticker',
      media: webpPath,
      mimetype: 'image/webp',
      width: 512,
      height: 512,
      isAnimated,
      audioMessage: {
        url: audio.url,
        directPath: audio.directPath,
        fileSha256: audio.fileSha256,
        fileLength: audio.fileLength,
        mimetype: 'audio/ogg; codecs=opus',
        seconds,
        ptt: true
      }
    }
    if (firstFrameLength) sticker.firstFrameLength = firstFrameLength
    await ctx.client.newsletter.send(ctx.chatJid, sticker)
    return
  }
  const uploadOptions = { type: 'sticker', mimetype: 'image/webp' }
  if (firstFrameLength) uploadOptions.firstFrameLength = firstFrameLength
  const visual = await ctx.client.message.upload(webpPath, uploadOptions)
  const audio = await ctx.client.message.upload(oggPath, {
    type: 'ptt',
    mimetype: 'audio/ogg; codecs=opus'
  })
  const stickerMessage = {
    url: visual.url,
    directPath: visual.directPath,
    mediaKey: visual.mediaKey,
    fileSha256: visual.fileSha256,
    fileEncSha256: visual.fileEncSha256,
    fileLength: visual.fileLength,
    mediaKeyTimestamp: visual.mediaKeyTimestamp,
    mimetype: 'image/webp',
    width: 512,
    height: 512,
    isAnimated,
    stickerSentTs: Date.now(),
    audioMessage: {
      url: audio.url,
      directPath: audio.directPath,
      mediaKey: audio.mediaKey,
      fileSha256: audio.fileSha256,
      fileEncSha256: audio.fileEncSha256,
      fileLength: audio.fileLength,
      mediaKeyTimestamp: audio.mediaKeyTimestamp,
      mimetype: 'audio/ogg; codecs=opus',
      seconds,
      ptt: true,
      streamingSidecar: audio.streamingSidecar
    }
  }
  if (firstFrameLength) stickerMessage.firstFrameLength = firstFrameLength
  if (visual.firstFrameSidecar) stickerMessage.firstFrameSidecar = visual.firstFrameSidecar
  await ctx.client.message.send(ctx.chatJid, { stickerMessage })
}

function senderKey(ctx) {
  return ctx.senderJid || ctx.chatJid
}

async function saveFlow(ctx) {
  const found = findMedia(ctx.event)
  if (!found || found.kind === 'other') {
    await ctx.reply('Reply to a voice note or audio file with .as save.')
    return
  }
  if (found.kind === 'video' || found.kind === 'image') {
    await ctx.reply('That is not audio. Reply to a voice note or audio file with .as save.')
    return
  }
  const dir = await mkdtemp(join(tmpdir(), 'as-save-'))
  const filePath = join(dir, 'input')
  try {
    try {
      await downloadMediaToFile(ctx.client, found.source, filePath)
    } catch {
      await ctx.reply('Could not download that audio. It may have expired.')
      return
    }
    const detected = await fileTypeFromFile(filePath)
    if (!detected || !audioMimeTypes.has(detected.mime)) {
      await ctx.reply('That is not audio. Reply to a voice note or audio file with .as save.')
      return
    }
    let saved
    try {
      saved = await extractSavedAudio(filePath, dir)
    } catch (error) {
      if (error.code === 'ffmpeg-missing') {
        await ctx.reply('ffmpeg is not installed on this phone, and .as needs it to convert the audio. Install it with: pkg install ffmpeg')
        return
      }
      if (error.code === 'no-audio') {
        await ctx.reply('That audio has no sound in it, so it cannot be saved.')
        return
      }
      ctx.logger?.warn('audio save failed', { message: error.message })
      await ctx.reply('Could not save that audio.')
      return
    }
    const ogg = await readFile(saved.oggPath)
    saveAudio(senderKey(ctx), { ogg, seconds: saved.seconds })
    await ctx.reply('Audio saved. Reply to a photo with .as to make the audio sticker.')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export default {
  name: 'as',
  description: 'Make an audio sticker from a video, or from a photo with saved audio: reply to audio with .as save, then reply to a photo with .as',
  usage: '.as (reply to a video) | .as save (reply to audio) then .as (reply to a photo)',
  async execute(ctx) {
    if (ctx.args[0]?.toLowerCase() === 'save') {
      await saveFlow(ctx)
      return
    }
    const found = findMedia(ctx.event)
    if (!found || found.kind === 'other') {
      await ctx.reply('Reply to a video with .as, or save audio with .as save then reply to a photo with .as.')
      return
    }
    const dir = await mkdtemp(join(tmpdir(), 'as-'))
    const filePath = join(dir, 'input')
    try {
      try {
        await downloadMediaToFile(ctx.client, found.source, filePath)
      } catch {
        await ctx.reply('Could not download that media. It may have expired.')
        return
      }
      const detected = await fileTypeFromFile(filePath)
      const isVideo = detected && videoMimeTypes.has(detected.mime)
      const isImage = detected && imageMimeTypes.has(detected.mime)
      const isAudio = detected && audioMimeTypes.has(detected.mime)
      if (found.kind === 'audio' || (found.kind === 'document' && isAudio)) {
        await ctx.reply('To use this audio, reply to it with .as save first.')
        return
      }
      if ((found.kind === 'video' || found.kind === 'document') && isVideo) {
        let converted
        try {
          await ctx.reply('Making your audio sticker, this takes a moment...')
          converted = await convertToAudioSticker(filePath, dir, {
            durationSeconds: found.message.seconds
          })
        } catch (error) {
          if (error.code === 'ffmpeg-missing') {
            await ctx.reply('ffmpeg is not installed on this phone, and .as needs it to convert the video. Install it with: pkg install ffmpeg')
            return
          }
          if (error.code === 'no-audio') {
            await ctx.reply('That video has no audio track, so it cannot become an audio sticker.')
            return
          }
          if (error.code === 'too-big') {
            await ctx.reply('That clip is still over the 500 KB sticker limit even at the lowest quality. Try a shorter video.')
            return
          }
          ctx.logger?.warn('audio sticker conversion failed', { message: error.message })
          await ctx.reply('Could not make the sticker from that video.')
          return
        }
        await sendAudioSticker(ctx, {
          webpPath: converted.webpPath,
          oggPath: converted.oggPath,
          seconds: converted.seconds,
          firstFrameLength: converted.firstFrameLength,
          isAnimated: true
        })
        await ctx.reply('Audio sticker sent.')
        return
      }
      if (found.kind === 'image' || (found.kind === 'document' && isImage)) {
        if (!isImage) {
          await ctx.reply('That is not a photo. Send a photo to turn it into an audio sticker.')
          return
        }
        const key = senderKey(ctx)
        if (!hasSavedAudio(key)) {
          await ctx.reply('No audio saved yet. Reply to a voice note or audio file with .as save first, then reply to a photo with .as.')
          return
        }
        let converted
        try {
          await ctx.reply('Making your audio sticker, this takes a moment...')
          converted = await convertImageToStaticSticker(filePath, dir)
        } catch (error) {
          if (error.code === 'ffmpeg-missing') {
            await ctx.reply('ffmpeg is not installed on this phone, and .as needs it to convert the photo. Install it with: pkg install ffmpeg')
            return
          }
          if (error.code === 'too-big') {
            await ctx.reply('That photo is still over the 500 KB sticker limit even at the lowest quality. Try a smaller photo.')
            return
          }
          ctx.logger?.warn('static sticker conversion failed', { message: error.message })
          await ctx.reply('Could not make the sticker from that photo.')
          return
        }
        const saved = takeAudio(key)
        const oggPath = join(dir, 'sound.ogg')
        await writeFile(oggPath, saved.ogg)
        try {
          await sendAudioSticker(ctx, {
            webpPath: converted.webpPath,
            oggPath,
            seconds: saved.seconds,
            firstFrameLength: null,
            isAnimated: false
          })
        } catch (error) {
          saveAudio(key, saved)
          throw error
        }
        await ctx.reply('Audio sticker sent.')
        return
      }
      if (found.kind === 'video') {
        await ctx.reply('That is not a video. Send a video to turn it into an audio sticker.')
        return
      }
      await ctx.reply('That is not a video, photo or audio file.')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}
