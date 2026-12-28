import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileTypeFromFile, supportedMimeTypes } from 'file-type'

const videoMimeTypes = new Set(
  [...supportedMimeTypes].filter((mime) => mime.split('/')[0] === 'video')
)

mkdirSync('/tmp/zapo-bot-test', { recursive: true })
execFileSync('ffmpeg', [
  '-y', '-v', 'error',
  '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=10',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
  '/tmp/zapo-bot-test/sample.mp4'
])
writeFileSync('/tmp/zapo-bot-test/sample.txt', 'hello, this is plain text, not a video\n')

const video = await fileTypeFromFile('/tmp/zapo-bot-test/sample.mp4')
console.log('mp4 detected:', JSON.stringify(video))
const text = await fileTypeFromFile('/tmp/zapo-bot-test/sample.txt')
console.log('txt detected:', JSON.stringify(text))
if (!video || video.mime !== 'video/mp4') {
  console.log('ERROR: mp4 was not detected as video/mp4')
  process.exitCode = 1
}
if (text && videoMimeTypes.has(text.mime)) {
  console.log('ERROR: txt was detected as video')
  process.exitCode = 1
}
console.log('mimetype test done')
