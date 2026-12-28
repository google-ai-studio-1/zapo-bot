import { spawn } from 'node:child_process'

export function remuxMp4(inputPath, outputPath) {
  return new Promise((resolve, reject) => {
    let proc
    try {
      proc = spawn(
        'ffmpeg',
        ['-v', 'error', '-y', '-i', inputPath, '-c', 'copy', '-movflags', '+faststart', outputPath],
        { stdio: ['ignore', 'ignore', 'pipe'] }
      )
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
      if (error.code === 'ENOENT') {
        const missing = new Error('ffmpeg is not installed')
        missing.code = 'ffmpeg-missing'
        finish(missing)
      } else {
        finish(error)
      }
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
