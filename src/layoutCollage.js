import { execFile } from 'node:child_process'

export const CANVAS_WIDTH = 1080
export const CANVAS_HEIGHT = 1920

export const TEMPLATES = [
  {
    cells: [
      { x: 0, y: 0, w: 540, h: 960 },
      { x: 540, y: 0, w: 540, h: 960 },
      { x: 0, y: 960, w: 540, h: 960 },
      { x: 540, y: 960, w: 540, h: 960 }
    ]
  },
  {
    cells: [
      { x: 0, y: 0, w: 1080, h: 640 },
      { x: 0, y: 640, w: 1080, h: 640 },
      { x: 0, y: 1280, w: 1080, h: 640 }
    ]
  },
  {
    cells: [
      { x: 0, y: 0, w: 1080, h: 960 },
      { x: 0, y: 960, w: 540, h: 960 },
      { x: 540, y: 960, w: 540, h: 960 }
    ]
  },
  {
    cells: [
      { x: 0, y: 0, w: 1080, h: 960 },
      { x: 0, y: 960, w: 1080, h: 960 }
    ]
  },
  {
    cells: [
      { x: 0, y: 0, w: 540, h: 576 },
      { x: 540, y: 0, w: 540, h: 576 },
      { x: 0, y: 576, w: 1080, h: 768 },
      { x: 0, y: 1344, w: 540, h: 576 },
      { x: 540, y: 1344, w: 540, h: 576 }
    ]
  },
  {
    cells: [
      { x: 0, y: 0, w: 540, h: 640 },
      { x: 540, y: 0, w: 540, h: 640 },
      { x: 0, y: 640, w: 540, h: 640 },
      { x: 540, y: 640, w: 540, h: 640 },
      { x: 0, y: 1280, w: 540, h: 640 },
      { x: 540, y: 1280, w: 540, h: 640 }
    ]
  }
]

export function runCommand(command, args) {
  return new Promise((resolve, reject) => {
    execFile(command, args, (error, stdout, stderr) => {
      if (error) {
        if (error.code === 'ENOENT') {
          const missing = new Error('ffmpeg is not installed')
          missing.code = 'ffmpeg-missing'
          reject(missing)
          return
        }
        const failed = new Error((stderr || error.message || '').trim())
        failed.code = 'compose-failed'
        reject(failed)
        return
      }
      resolve(stdout)
    })
  })
}

export async function composeLayout(photoPaths, templateIndex, outPath, options = {}) {
  const template = TEMPLATES[templateIndex]
  if (!template) {
    const error = new Error('unknown template')
    error.code = 'bad-template'
    throw error
  }
  if (photoPaths.length !== template.cells.length) {
    const error = new Error(`template ${templateIndex + 1} needs ${template.cells.length} photos`)
    error.code = 'photo-count'
    throw error
  }
  const ffmpegPath = options.ffmpegPath ?? 'ffmpeg'
  const parts = []
  const inputs = []
  for (let i = 0; i < photoPaths.length; i += 1) {
    const cell = template.cells[i]
    inputs.push('-i', photoPaths[i])
    parts.push(`[${i}:v]scale=${cell.w}:${cell.h}:force_original_aspect_ratio=increase,crop=${cell.w}:${cell.h}[v${i}]`)
  }
  const layout = template.cells.map((cell) => `${cell.x}_${cell.y}`).join('|')
  const labels = template.cells.map((_, i) => `[v${i}]`).join('')
  parts.push(`${labels}xstack=inputs=${template.cells.length}:layout=${layout},format=yuv420p[out]`)
  await runCommand(ffmpegPath, [
    '-y', '-nostdin', '-v', 'error',
    ...inputs,
    '-filter_complex', parts.join(';'),
    '-map', '[out]',
    '-q:v', '4',
    outPath
  ])
  return { width: CANVAS_WIDTH, height: CANVAS_HEIGHT }
}
