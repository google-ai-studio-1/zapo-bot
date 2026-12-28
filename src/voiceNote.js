import { spawn } from 'node:child_process'

const WAVEFORM_POINTS = 64
const WAVEFORM_SAMPLE_RATE = 8000

function ffmpegMissingError() {
  const error = new Error('ffmpeg is not installed')
  error.code = 'ffmpeg-missing'
  return error
}

function noAudioError() {
  const error = new Error('That audio has no sound in it')
  error.code = 'no-audio'
  return error
}

function runFfmpeg(ffmpegPath, args) {
  return new Promise((resolve, reject) => {
    let proc
    try {
      proc = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      reject(error)
      return
    }
    const stdout = []
    const stderr = []
    let settled = false
    const finish = (error, result) => {
      if (settled) return
      settled = true
      if (error) reject(error)
      else resolve(result)
    }
    proc.stdout.on('data', (chunk) => stdout.push(chunk))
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
      finish(null, Buffer.concat(stdout))
    })
  })
}

export function computeWaveform(pcm) {
  const sampleCount = Math.floor(pcm.length / 2)
  const waveform = new Uint8Array(WAVEFORM_POINTS)
  if (sampleCount === 0) return waveform
  const blockSize = Math.max(1, Math.floor(sampleCount / WAVEFORM_POINTS))
  const means = []
  for (let i = 0; i < WAVEFORM_POINTS; i++) {
    let sum = 0
    let count = 0
    for (let j = 0; j < blockSize; j++) {
      const offset = (i * blockSize + j) * 2
      if (offset + 1 < pcm.length) {
        sum += Math.abs(pcm.readInt16LE(offset))
        count += 1
      }
    }
    means.push(count > 0 ? sum / count : 0)
  }
  const peak = Math.max(...means) || 1
  for (let i = 0; i < WAVEFORM_POINTS; i++) {
    waveform[i] = Math.floor((means[i] / peak) * 100)
  }
  return waveform
}

export async function decodePcm(inputPath, sampleRate, ffmpegPath = 'ffmpeg') {
  return runFfmpeg(ffmpegPath, [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    '-i', inputPath, '-vn', '-ac', '1', '-ar', String(sampleRate),
    '-f', 's16le', 'pipe:1'
  ])
}

export async function waveformFromFile(inputPath, ffmpegPath = 'ffmpeg') {
  const pcm = await decodePcm(inputPath, WAVEFORM_SAMPLE_RATE, ffmpegPath)
  const sampleCount = Math.floor(pcm.length / 2)
  if (sampleCount === 0) throw noAudioError()
  return {
    waveform: computeWaveform(pcm),
    seconds: Math.max(1, Math.round(sampleCount / WAVEFORM_SAMPLE_RATE))
  }
}

export async function normalizeVoiceNote(inputPath, outputPath, ffmpegPath = 'ffmpeg') {
  await runFfmpeg(ffmpegPath, [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-i', inputPath, '-vn', '-c:a', 'libopus', '-b:a', '64000', '-ar', '48000',
    '-ac', '1', '-application', 'audio', '-frame_duration', '20',
    '-avoid_negative_ts', 'make_zero', '-map_metadata', '-1', '-f', 'ogg', outputPath
  ])
  return outputPath
}
