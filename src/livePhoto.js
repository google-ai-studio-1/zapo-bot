import { spawn } from 'node:child_process'

export const LIVE_PHOTO_SECONDS = 3
export const MOTION_PHOTO = 12

function ffmpegMissingError() {
  const error = new Error('ffmpeg is not installed')
  error.code = 'ffmpeg-missing'
  return error
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    let proc
    try {
      proc = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] })
    } catch (error) {
      reject(error)
      return
    }
    const stderr = []
    let settled = false
    const finish = (error) => {
      if (settled) return
      settled = true
      if (error) reject(error)
      else resolve()
    }
    proc.stderr.on('data', (chunk) => stderr.push(chunk))
    proc.on('error', (error) => {
      if (error.code === 'ENOENT') finish(ffmpegMissingError())
      else finish(error)
    })
    proc.on('close', (code) => {
      if (code !== 0) {
        const detail = Buffer.concat(stderr).toString('utf8').trim().slice(-500)
        finish(new Error(`ffmpeg exited ${code}${detail ? `: ${detail}` : ''}`))
        return
      }
      finish(null)
    })
  })
}

export function circleFitSize(srcWidth, srcHeight, canvas) {
  const aspect = srcWidth / srcHeight
  const denom = Math.sqrt(aspect * aspect + 1)
  let width = Math.floor((aspect * canvas) / denom)
  let height = Math.floor(canvas / denom)
  width -= width % 2
  height -= height % 2
  return { width, height, x: (canvas - width) / 2, y: (canvas - height) / 2 }
}

export async function probeVideoSize(inputPath) {
  return new Promise((resolve) => {
    let proc
    try {
      proc = spawn('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:stream_tags=rotate:stream_side_data=rotation', '-of', 'json', inputPath], { stdio: ['ignore', 'pipe', 'ignore'] })
    } catch {
      resolve(null)
      return
    }
    const stdout = []
    proc.stdout.on('data', (chunk) => stdout.push(chunk))
    proc.on('error', () => resolve(null))
    proc.on('close', (code) => {
      if (code !== 0) {
        resolve(null)
        return
      }
      try {
        const parsed = JSON.parse(Buffer.concat(stdout).toString('utf8'))
        const stream = parsed?.streams?.[0]
        let width = stream?.width
        let height = stream?.height
        if (typeof width !== 'number' || typeof height !== 'number' || width <= 0 || height <= 0) {
          resolve(null)
          return
        }
        const rotation = Number(stream?.tags?.rotate ?? stream?.side_data_list?.find((entry) => typeof entry?.rotation === 'number')?.rotation ?? 0)
        if (Math.abs(rotation) === 90 || Math.abs(rotation) === 270) {
          const swapped = width
          width = height
          height = swapped
        }
        resolve({ width, height })
      } catch {
        resolve(null)
      }
    })
  })
}

export async function fitVideoForCircle(inputPath, outputPath) {
  const size = await probeVideoSize(inputPath)
  if (!size) throw new Error('could not read video size')
  let canvas = Math.max(size.width, size.height)
  canvas -= canvas % 2
  const fit = circleFitSize(size.width, size.height, canvas)
  const sigma = Math.max(1, Math.round(canvas / 24))
  const filter = `[0:v]scale=${canvas}:${canvas}:force_original_aspect_ratio=increase,crop=${canvas}:${canvas},gblur=sigma=${sigma}[bg];[0:v]scale=${fit.width}:${fit.height}[fg];[bg][fg]overlay=${fit.x}:${fit.y},format=yuv420p[out]`
  await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', inputPath, '-filter_complex', filter, '-map', '[out]', '-map', '0:a?', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'copy', '-movflags', '+faststart', outputPath])
}

export async function trimVideo(inputPath, outputPath, seconds) {
  await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', inputPath, '-t', String(seconds), '-c', 'copy', outputPath])
}

export async function extractFirstFrame(inputPath, outputPath) {
  await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', inputPath, '-frames:v', '1', '-q:v', '2', outputPath])
}

export async function probeDurationSeconds(inputPath) {
  return new Promise((resolve) => {
    let proc
    try {
      proc = spawn('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', inputPath], { stdio: ['ignore', 'pipe', 'ignore'] })
    } catch {
      resolve(null)
      return
    }
    const stdout = []
    proc.stdout.on('data', (chunk) => stdout.push(chunk))
    proc.on('error', () => resolve(null))
    proc.on('close', (code) => {
      if (code !== 0) {
        resolve(null)
        return
      }
      const value = Number(Buffer.concat(stdout).toString('utf8').trim())
      resolve(Number.isFinite(value) && value > 0 ? value : null)
    })
  })
}
