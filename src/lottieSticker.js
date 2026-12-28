import { execFile } from 'node:child_process'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { inflateRawSync } from 'node:zlib'
import { findBestEncode, parseWebpInfo } from './audioSticker.js'

export { findBestEncode }

const runFile = promisify(execFile)
const MAX_WEBP_BYTES = 500000
const ASSET_MIMETYPES = {
  png: 'image/png',
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif'
}

function fail(code, message) {
  const error = new Error(message)
  error.code = code
  throw error
}

export function readZipEntries(data) {
  let eocd = -1
  for (let offset = data.length - 22; offset >= 0; offset -= 1) {
    if (data.readUInt32LE(offset) === 0x06054b50) {
      eocd = offset
      break
    }
  }
  if (eocd < 0) fail('was-parse', 'the sticker file is not a WAS container')
  const count = data.readUInt16LE(eocd + 10)
  let offset = data.readUInt32LE(eocd + 16)
  const entries = new Map()
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > data.length || data.readUInt32LE(offset) !== 0x02014b50) {
      fail('was-parse', 'the sticker file is not a WAS container')
    }
    const method = data.readUInt16LE(offset + 10)
    const compressedSize = data.readUInt32LE(offset + 20)
    const nameLength = data.readUInt16LE(offset + 28)
    const extraLength = data.readUInt16LE(offset + 30)
    const commentLength = data.readUInt16LE(offset + 32)
    const localOffset = data.readUInt32LE(offset + 42)
    const name = data.toString('utf8', offset + 46, offset + 46 + nameLength)
    if (localOffset + 30 > data.length || data.readUInt32LE(localOffset) !== 0x04034b50) {
      fail('was-parse', 'the sticker file is not a WAS container')
    }
    const localNameLength = data.readUInt16LE(localOffset + 26)
    const localExtraLength = data.readUInt16LE(localOffset + 28)
    const start = localOffset + 30 + localNameLength + localExtraLength
    const compressed = data.subarray(start, start + compressedSize)
    let content
    if (method === 0) content = Buffer.from(compressed)
    else if (method === 8) content = inflateRawSync(compressed)
    else fail('was-parse', 'the sticker file uses an unsupported WAS compression')
    entries.set(name, content)
    offset += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

export function extractWasAnimation(data) {
  const entries = readZipEntries(data)
  const raw = entries.get('animation/animation.json')
  if (!raw) fail('was-parse', 'the sticker file has no primary animation')
  const animation = JSON.parse(raw.toString('utf8'))
  for (const asset of animation.assets ?? []) {
    if (!asset.p || asset.p.startsWith('data:')) continue
    const candidates = [join(asset.u ?? '', asset.p), asset.p, join('animation', asset.p)]
    const found = candidates.map((name) => entries.get(name.replaceAll('\\', '/'))).find(Boolean)
    if (!found) continue
    const extension = asset.p.split('.').at(-1)?.toLowerCase()
    const mimetype = ASSET_MIMETYPES[extension] ?? 'image/png'
    asset.p = `data:${mimetype};base64,${found.toString('base64')}`
    asset.u = ''
    asset.e = 1
  }
  return animation
}

let canvasKitPromise = null

async function loadCanvasKit() {
  if (!canvasKitPromise) {
    canvasKitPromise = (async () => {
      const { default: CanvasKitInit } = await import('canvaskit-wasm/bin/full/canvaskit.js')
      const require = createRequire(import.meta.url)
      const binDir = dirname(require.resolve('canvaskit-wasm/bin/full/canvaskit.js'))
      return CanvasKitInit({ locateFile: (file) => join(binDir, file) })
    })()
  }
  return canvasKitPromise
}

async function renderFrames(animation, framesDir) {
  const ck = await loadCanvasKit()
  const skottie = ck.MakeAnimation(JSON.stringify(animation))
  if (!skottie) fail('lottie-render', 'the sticker animation could not be read')
  const fps = skottie.fps() || animation.fr
  if (!fps) fail('lottie-render', 'the sticker animation has no frame rate')
  const totalFrames = Math.max(1, Math.round(skottie.duration() * fps))
  const surface = ck.MakeSurface(512, 512)
  if (!surface) fail('lottie-render', 'the sticker animation could not be rendered')
  const [width, height] = skottie.size()
  const scale = Math.min(512 / width, 512 / height)
  const drawWidth = width * scale
  const drawHeight = height * scale
  const left = (512 - drawWidth) / 2
  const top = (512 - drawHeight) / 2
  let rendered = 0
  for (let frame = 0; frame < totalFrames; frame += 1) {
    const canvas = surface.getCanvas()
    canvas.clear(ck.TRANSPARENT)
    skottie.seekFrame(frame)
    skottie.render(canvas, ck.LTRBRect(left, top, left + drawWidth, top + drawHeight))
    const image = surface.makeImageSnapshot()
    const png = image.encodeToBytes(ck.ImageFormat.PNG)
    image.delete()
    if (!png) fail('lottie-render', 'the sticker animation could not be rendered')
    await writeFile(join(framesDir, `frame${String(rendered).padStart(4, '0')}.png`), png)
    rendered += 1
  }
  surface.delete()
  skottie.delete()
  return { frames: rendered, fps }
}

async function encodeFrames(framesDir, frames, fps, outDir, options) {
  const ffmpegPath = options.ffmpegPath ?? 'ffmpeg'
  const maxWebpBytes = options.maxWebpBytes ?? MAX_WEBP_BYTES
  const webpPath = join(outDir, 'sticker.webp')
  const probe = async (quality, step) => {
    const args = [
      '-y', '-nostdin', '-v', 'error',
      '-framerate', String(fps),
      '-i', join(framesDir, 'frame%04d.png')
    ]
    if (step > 1) args.push('-vf', `fps=${fps / step}`)
    args.push(
      '-c:v', 'libwebp_anim', '-lossless', '0', '-quality', String(quality),
      '-loop', '0', '-an', webpPath
    )
    try {
      await runFile(ffmpegPath, args)
    } catch (error) {
      if (error.code === 'ENOENT') fail('ffmpeg-missing', 'ffmpeg is not installed')
      throw error
    }
    return (await stat(webpPath)).size
  }
  const result = await findBestEncode(probe, maxWebpBytes, Math.max(1, frames - 1))
  if (result === null) fail('too-big', 'the sticker is over the size limit even at the lowest quality')
  const info = parseWebpInfo(await readFile(webpPath))
  if (info === null) fail('webp-parse', 'the sticker could not be read back')
  return { webpPath, firstFrameLength: info.firstFrameLength, isAnimated: info.isAnimated }
}

export async function convertLottieAnimationToAnimatedWebp(animation, outDir, options = {}) {
  validateLottieAnimation(animation)
  const framesDir = join(outDir, 'frames')
  await mkdir(framesDir, { recursive: true })
  const { frames, fps } = await renderFrames(animation, framesDir)
  return encodeFrames(framesDir, frames, fps, outDir, options)
}

export async function convertWasToAnimatedWebp(inputPath, outDir, options = {}) {
  const data = await readFile(inputPath)
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') {
    const webpInfo = parseWebpInfo(data)
    return {
      webpPath: inputPath,
      firstFrameLength: webpInfo?.firstFrameLength ?? null,
      isAnimated: webpInfo?.isAnimated ?? data.includes('ANMF')
    }
  }
  return convertLottieAnimationToAnimatedWebp(extractWasAnimation(data), outDir, options)
}

export function validateLottieAnimation(animation) {
  const bad = (reason) => fail('lottie-invalid', reason)
  if (!animation || typeof animation !== 'object' || Array.isArray(animation)) {
    bad('the JSON is not a Lottie animation object')
  }
  if (typeof animation.v !== 'string' || !animation.v) {
    bad('the Lottie JSON has no version field "v"')
  }
  for (const key of ['fr', 'ip', 'op', 'w', 'h']) {
    if (typeof animation[key] !== 'number' || !Number.isFinite(animation[key])) {
      bad(`the Lottie JSON field "${key}" must be a number`)
    }
  }
  if (animation.fr <= 0) bad('the Lottie frame rate "fr" must be above 0')
  if (animation.op <= animation.ip) bad('the Lottie out point "op" must be after the in point "ip"')
  if (animation.w <= 0 || animation.h <= 0) bad('the Lottie size "w"/"h" must be above 0')
  if (!Array.isArray(animation.layers) || animation.layers.length === 0) {
    bad('the Lottie JSON has no layers')
  }
  for (const layer of animation.layers) {
    if (!layer || typeof layer !== 'object' || typeof layer.ty !== 'number') {
      bad('every Lottie layer must be an object with a numeric "ty" type')
    }
  }
  if (animation.assets !== undefined && !Array.isArray(animation.assets)) {
    bad('the Lottie "assets" field must be an array')
  }
  for (const asset of animation.assets ?? []) {
    if (!asset || typeof asset !== 'object') bad('every Lottie asset must be an object')
    if (asset.p && !String(asset.p).startsWith('data:') && !Array.isArray(asset.layers)) {
      bad('the Lottie JSON references external asset files that are not included; embed them as data URIs')
    }
  }
  const durationSeconds = (animation.op - animation.ip) / animation.fr
  if (durationSeconds > 10) {
    bad('the animation is longer than 10 seconds, the WhatsApp sticker limit')
  }
  if (1000 / animation.fr < 8) {
    bad('the frame rate is above the WhatsApp sticker limit of one frame per 8 ms')
  }
  return animation
}

