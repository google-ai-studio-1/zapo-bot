import { decodePcm } from '../src/voiceNote.js'

const POINTS = 64

const [audioPath, waveformArg] = process.argv.slice(2)
if (!audioPath || !waveformArg) {
  console.error('Usage: node tests/waveform-verify.mjs <audio.opus> <base64-waveform | 12,45,0,...>')
  process.exit(1)
}

const target = /^[0-9,]+$/.test(waveformArg)
  ? Uint8Array.from(waveformArg.split(',').map((n) => Number(n)))
  : Buffer.from(waveformArg, 'base64')
if (target.length !== POINTS) {
  console.error(`Expected ${POINTS} waveform values, got ${target.length}`)
  process.exit(1)
}

function summarize(pcm, measure, round) {
  const sampleCount = Math.floor(pcm.length / 2)
  const blockSize = Math.max(1, Math.floor(sampleCount / POINTS))
  const values = []
  for (let i = 0; i < POINTS; i++) {
    let sum = 0
    let peak = 0
    let squares = 0
    let count = 0
    for (let j = 0; j < blockSize; j++) {
      const offset = (i * blockSize + j) * 2
      if (offset + 1 < pcm.length) {
        const sample = Math.abs(pcm.readInt16LE(offset))
        sum += sample
        squares += sample * sample
        if (sample > peak) peak = sample
        count += 1
      }
    }
    if (count === 0) values.push(0)
    else if (measure === 'peak') values.push(peak)
    else if (measure === 'rms') values.push(Math.sqrt(squares / count))
    else values.push(sum / count)
  }
  const max = Math.max(...values) || 1
  return Uint8Array.from(values.map((v) => {
    const scaled = (v / max) * 100
    return round === 'round' ? Math.round(scaled) : Math.floor(scaled)
  }))
}

function diff(a, b) {
  let different = 0
  let maxDiff = 0
  for (let i = 0; i < POINTS; i++) {
    const d = Math.abs(a[i] - b[i])
    if (d > 0) different += 1
    if (d > maxDiff) maxDiff = d
  }
  return { different, maxDiff, exact: different === 0 }
}

console.log('target:', [...target].join(','))
for (const rate of [8000, 16000, 48000]) {
  const pcm = await decodePcm(audioPath, rate)
  for (const measure of ['mean', 'peak', 'rms']) {
    for (const round of ['floor', 'round']) {
      const candidate = summarize(pcm, measure, round)
      const result = diff(candidate, target)
      console.log(`${rate}Hz ${measure} ${round}: exact=${result.exact} different=${result.different}/64 maxDiff=${result.maxDiff}`)
    }
  }
}
