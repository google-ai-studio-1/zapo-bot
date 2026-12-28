import { execFile } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const runFile = promisify(execFile)

const MAX_AUDIO_SECONDS = 5
const MAX_SAVED_AUDIO_SECONDS = 10
const MAX_VISUAL_SECONDS = 6
const MAX_WEBP_BYTES = 480000
const MAX_OGG_BYTES = 1000000
const MAX_QUALITY = 100

function fail(code, message) {
  const error = new Error(message)
  error.code = code
  throw error
}

export async function findBestEncode(probe, limit, maxStep = Infinity) {
  let step = 1
  for (;;) {
    if (await probe(MAX_QUALITY, step) <= limit) return { quality: MAX_QUALITY, step }
    const floorSize = await probe(0, step)
    if (floorSize > limit) {
      if (step >= maxStep) return null
      step = Math.min(maxStep, Math.max(step + 1, Math.ceil(step * floorSize / limit)))
      continue
    }
    let low = 1
    let high = MAX_QUALITY - 1
    let best = 0
    while (low <= high) {
      const quality = Math.floor((low + high) / 2)
      if (await probe(quality, step) <= limit) {
        best = quality
        low = quality + 1
      } else {
        high = quality - 1
      }
    }
    await probe(best, step)
    return { quality: best, step }
  }
}

export function buildVideoFilter(fps) {
  return `scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1,format=yuva420p,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,fps=${fps}`
}

export function buildImageFilter() {
  return 'scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1,format=yuva420p,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000'
}

export function parseWebpInfo(data) {
  if (data.length < 20) return null
  if (data.toString('latin1', 0, 4) !== 'RIFF') return null
  if (data.toString('latin1', 8, 12) !== 'WEBP') return null
  if (data.toString('latin1', 12, 16) !== 'VP8X') return null
  const width = data.readUIntLE(24, 3) + 1
  const height = data.readUIntLE(27, 3) + 1
  const hasAlpha = (data[20] & 0x10) !== 0
  let offset = 12 + 8 + 10
  let firstFrameLength = null
  while (offset + 8 <= data.length) {
    const type = data.toString('latin1', offset, offset + 4)
    let chunkSize = data.readUInt32LE(offset + 4)
    if (chunkSize % 2 !== 0) chunkSize += 1
    const nextOffset = offset + 8 + chunkSize
    if (nextOffset <= offset || nextOffset > data.length) return null
    if (type === 'ANMF') {
      firstFrameLength = nextOffset
      break
    }
    offset = nextOffset
  }
  return { width, height, hasAlpha, isAnimated: firstFrameLength !== null, firstFrameLength }
}

export function parseWebpFirstFrameLength(data) {
  return parseWebpInfo(data)?.firstFrameLength ?? null
}

async function runChecked(ffmpegPath, args) {
  try {
    await runFile(ffmpegPath, args)
  } catch (error) {
    if (error.code === 'ENOENT') fail('ffmpeg-missing', 'ffmpeg is not installed')
    throw error
  }
}

async function extractAudio(inputPath, oggPath, cut, ffmpegPath) {
  try {
    await runChecked(ffmpegPath, [
      '-y', '-nostdin', '-v', 'error', '-ss', '0', '-t', String(cut), '-i', inputPath,
      '-vn', '-c:a', 'libopus', '-b:a', '64k', '-ac', '1', '-ar', '48000', oggPath
    ])
  } catch (error) {
    if (error.code === 'ffmpeg-missing') throw error
    fail('no-audio', 'the video has no audio track')
  }
  const { size } = await stat(oggPath)
  if (size === 0 || size > MAX_OGG_BYTES) fail('no-audio', 'the audio track could not be extracted')
}

async function probeOggSeconds(oggPath, cut, ffprobePath) {
  try {
    const { stdout } = await runFile(ffprobePath, [
      '-v', 'error', '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1', oggPath
    ])
    const seconds = Math.floor(Number.parseFloat(stdout.trim()))
    if (Number.isFinite(seconds) && seconds > 0) return seconds
  } catch {
    return Math.floor(cut)
  }
  return Math.floor(cut)
}

async function probeVideoFps(inputPath, ffprobePath) {
  let stdout
  try {
    ;({ stdout } = await runFile(ffprobePath, [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=avg_frame_rate,r_frame_rate',
      '-of', 'default=noprint_wrappers=1', inputPath
    ]))
  } catch {
    fail('fps-probe', 'the video frame rate could not be read')
  }
  for (const line of stdout.split('\n')) {
    const value = line.split('=')[1]?.trim()
    if (!value) continue
    const [numerator, denominator] = value.split('/').map(Number)
    const fps = denominator ? numerator / denominator : numerator
    if (Number.isFinite(fps) && fps > 0) return fps
  }
  fail('fps-probe', 'the video frame rate could not be read')
}

async function encodeVisual(inputPath, webpPath, cut, ffmpegPath, ffprobePath, maxWebpBytes) {
  const sourceFps = await probeVideoFps(inputPath, ffprobePath)
  const maxStep = Math.max(1, Math.ceil(sourceFps * cut) - 1)
  const probe = async (quality, step) => {
    await runChecked(ffmpegPath, [
      '-y', '-nostdin', '-v', 'error', '-ss', '0', '-t', String(cut), '-i', inputPath,
      '-vf', buildVideoFilter(sourceFps / step),
      '-c:v', 'libwebp', '-lossless', '0', '-quality', String(quality),
      '-loop', '0', '-an', webpPath
    ])
    return (await stat(webpPath)).size
  }
  const result = await findBestEncode(probe, maxWebpBytes, maxStep)
  if (result === null) fail('too-big', 'the sticker is over the size limit even at the lowest quality')
  return cut
}

export async function convertToAudioSticker(inputPath, outDir, options = {}) {
  const ffmpegPath = options.ffmpegPath ?? 'ffmpeg'
  const ffprobePath = options.ffprobePath ?? 'ffprobe'
  const maxWebpBytes = options.maxWebpBytes ?? MAX_WEBP_BYTES
  const cut = options.durationSeconds ? Math.min(options.durationSeconds, MAX_AUDIO_SECONDS) : MAX_AUDIO_SECONDS
  const visualCut = options.durationSeconds ? Math.min(options.durationSeconds, MAX_VISUAL_SECONDS) : MAX_VISUAL_SECONDS
  try {
    await runFile(ffmpegPath, ['-version'])
  } catch (error) {
    if (error.code === 'ENOENT') fail('ffmpeg-missing', 'ffmpeg is not installed')
    throw error
  }
  const oggPath = join(outDir, 'sound.ogg')
  const webpPath = join(outDir, 'sticker.webp')
  await extractAudio(inputPath, oggPath, cut, ffmpegPath)
  const seconds = await probeOggSeconds(oggPath, cut, ffprobePath)
  const visualSeconds = await encodeVisual(inputPath, webpPath, visualCut, ffmpegPath, ffprobePath, maxWebpBytes)
  const webpBytes = await readFile(webpPath)
  const firstFrameLength = parseWebpFirstFrameLength(webpBytes)
  if (firstFrameLength === null) fail('webp-parse', 'the sticker could not be read back')
  return { webpPath, oggPath, seconds, visualSeconds, firstFrameLength }
}

export async function extractSavedAudio(inputPath, outDir, options = {}) {
  const ffmpegPath = options.ffmpegPath ?? 'ffmpeg'
  const ffprobePath = options.ffprobePath ?? 'ffprobe'
  try {
    await runFile(ffmpegPath, ['-version'])
  } catch (error) {
    if (error.code === 'ENOENT') fail('ffmpeg-missing', 'ffmpeg is not installed')
    throw error
  }
  const oggPath = join(outDir, 'sound.ogg')
  await extractAudio(inputPath, oggPath, MAX_SAVED_AUDIO_SECONDS, ffmpegPath)
  const seconds = await probeOggSeconds(oggPath, MAX_SAVED_AUDIO_SECONDS, ffprobePath)
  return { oggPath, seconds }
}

export async function convertImageToStaticSticker(inputPath, outDir, options = {}) {
  const ffmpegPath = options.ffmpegPath ?? 'ffmpeg'
  const maxWebpBytes = options.maxWebpBytes ?? MAX_WEBP_BYTES
  try {
    await runFile(ffmpegPath, ['-version'])
  } catch (error) {
    if (error.code === 'ENOENT') fail('ffmpeg-missing', 'ffmpeg is not installed')
    throw error
  }
  const webpPath = join(outDir, 'sticker.webp')
  const probe = async (quality) => {
    await runChecked(ffmpegPath, [
      '-y', '-nostdin', '-v', 'error', '-i', inputPath,
      '-vf', buildImageFilter(),
      '-frames:v', '1',
      '-c:v', 'libwebp', '-lossless', '0', '-quality', String(quality),
      '-loop', '0', '-an', webpPath
    ])
    return (await stat(webpPath)).size
  }
  const result = await findBestEncode(probe, maxWebpBytes, 1)
  if (result === null) fail('too-big', 'the sticker is over the size limit even at the lowest quality')
  const webpBytes = await readFile(webpPath)
  const info = parseWebpInfo(webpBytes)
  if (info === null || info.isAnimated) fail('webp-parse', 'the sticker could not be read back')
  return { webpPath, firstFrameLength: null, isAnimated: false }
}
