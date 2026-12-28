import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { remuxMp4 } from '../src/videoRemux.js'

const runFile = promisify(execFile)

function check(condition, message) {
  if (!condition) {
    console.error('FAIL: ' + message)
    process.exitCode = 1
  }
}

async function probeCodec(path) {
  const { stdout } = await runFile('ffprobe', [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_name',
    '-of', 'csv=p=0',
    path
  ])
  return stdout.trim()
}

const dir = await mkdtemp(join(tmpdir(), 'remux-test-'))
try {
  const mkvPath = join(dir, 'input.mkv')
  const mp4Path = join(dir, 'output.mp4')
  await runFile('ffmpeg', [
    '-y',
    '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=10',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
    '-c:v', 'libx264', '-c:a', 'aac',
    '-shortest',
    mkvPath
  ])
  await remuxMp4(mkvPath, mp4Path)
  const bytes = await readFile(mp4Path)
  const moovIndex = bytes.indexOf('moov')
  const mdatIndex = bytes.indexOf('mdat')
  check(moovIndex !== -1 && mdatIndex !== -1 && moovIndex < mdatIndex, 'mkv: expected faststart mp4 with moov before mdat')
  check(await probeCodec(mp4Path) === 'h264', 'mkv: expected h264 stream copied without re-encode')
} finally {
  await rm(dir, { recursive: true, force: true })
}

if (!process.exitCode) console.log('videoRemux tests passed')
