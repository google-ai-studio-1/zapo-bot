import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import swgc from '../plugins/swgc.js'
import { recordLayoutPhoto, takeLayoutPhotos } from '../src/layoutPhotos.js'
import { composeLayout, TEMPLATES } from '../src/layoutCollage.js'

function fail(message) {
  console.error('FAIL: ' + message)
  process.exitCode = 1
}

function check(condition, message) {
  if (!condition) fail(message)
}

const groupJid = '120363123456789012@g.us'
const workdir = await mkdtemp(join(tmpdir(), 'swgc-layout-test-'))

function makeSolid(color, w, h, name) {
  const path = join(workdir, name)
  execFileSync('ffmpeg', ['-y', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=${w}x${h}:d=1`, '-frames:v', '1', path], { stdio: 'pipe' })
  return path
}

function probeSize(path) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', path], { encoding: 'utf8' }).trim()
  const [width, height] = out.split(',').map(Number)
  return { width, height }
}

function readPixel(path, x, y) {
  const out = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-vf', `format=rgb24,crop=1:1:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1024 })
  return [out[0], out[1], out[2]]
}

function closeTo(actual, expected, tolerance = 20) {
  return actual.every((value, i) => Math.abs(value - expected[i]) <= tolerance)
}

const red = makeSolid('red', 400, 800, 'red.jpg')
const green = makeSolid('green', 800, 400, 'green.jpg')
const blue = makeSolid('blue', 600, 600, 'blue.jpg')
const yellow = makeSolid('yellow', 300, 900, 'yellow.jpg')

const collage1 = join(workdir, 'collage1.jpg')
await composeLayout([red, green, blue, yellow], 0, collage1)
const size1 = probeSize(collage1)
check(size1.width === 1080 && size1.height === 1920, `collage-1: expected 1080x1920, got ${size1.width}x${size1.height}`)
check(closeTo(readPixel(collage1, 270, 480), [255, 0, 0]), 'collage-1: expected red in the top-left cell')
check(closeTo(readPixel(collage1, 810, 480), [0, 128, 0]), 'collage-1: expected green in the top-right cell')
check(closeTo(readPixel(collage1, 270, 1440), [0, 0, 255]), 'collage-1: expected blue in the bottom-left cell')
check(closeTo(readPixel(collage1, 810, 1440), [255, 255, 0]), 'collage-1: expected yellow in the bottom-right cell')

const collage6 = join(workdir, 'collage6.jpg')
await composeLayout([red, green, blue, yellow, red, green], 5, collage6)
const size6 = probeSize(collage6)
check(size6.width === 1080 && size6.height === 1920, `collage-6: expected 1080x1920, got ${size6.width}x${size6.height}`)

const collage4 = join(workdir, 'collage4.jpg')
await composeLayout([red, green], 3, collage4)
const size4 = probeSize(collage4)
check(size4.width === 1080 && size4.height === 1920, `collage-4: expected 1080x1920, got ${size4.width}x${size4.height}`)

let threwCount = false
try {
  await composeLayout([red, green, blue], 0, join(workdir, 'bad.jpg'))
} catch (error) {
  threwCount = error.code === 'photo-count'
}
check(threwCount, 'collage-count: expected a photo-count error for 3 photos on template 1')

let threwTemplate = false
try {
  await composeLayout([red], 9, join(workdir, 'bad2.jpg'))
} catch (error) {
  threwTemplate = error.code === 'bad-template'
}
check(threwTemplate, 'collage-template: expected a bad-template error for template 10')

let threwFfmpeg = false
try {
  await composeLayout([red, green], 3, join(workdir, 'bad3.jpg'), { ffmpegPath: '/nonexistent/ffmpeg' })
} catch (error) {
  threwFfmpeg = error.code === 'ffmpeg-missing'
}
check(threwFfmpeg, 'collage-ffmpeg: expected a ffmpeg-missing error for a bogus ffmpeg path')

check(TEMPLATES.map((t) => t.cells.length).join(',') === '4,3,3,2,5,6', 'templates: expected cell counts 4,3,3,2,5,6')

const redBytes = await readFile(red)

function photoEvent(chatJid, id, albumId, fromMe = false) {
  return {
    key: { remoteJid: chatJid, id, fromMe },
    message: {
      imageMessage: { width: 800, height: 600, jpegThumbnail: new Uint8Array([1, 2, 3]) },
      messageContextInfo: albumId ? {
        messageAssociation: {
          associationType: 1,
          parentMessageKey: { id: albumId, remoteJid: chatJid, fromMe: false }
        }
      } : undefined
    }
  }
}

function commandEvent(chatJid, quotedId, quotedKind = 'image') {
  const quoted = quotedKind === 'image'
    ? { imageMessage: { width: 800, height: 600 } }
    : { videoMessage: { width: 800, height: 600, seconds: 5 } }
  return {
    key: { remoteJid: chatJid, id: 'cmd1', fromMe: false },
    message: {
      extendedTextMessage: {
        text: '.swgc --layout',
        contextInfo: { stanzaId: quotedId, quotedMessage: quoted }
      }
    }
  }
}

const sent = []
const replies = []
const uploads = []
let uploadedSize = null

function makeClient({ download = redBytes } = {}) {
  return {
    message: {
      send: async (jid, content, options) => {
        sent.push({ jid, content, options })
        return { id: 'test' }
      },
      downloadToFile: async (source, filePath) => {
        await writeFile(filePath, download)
      },
      upload: async (source, options) => {
        uploads.push({ source, options })
        uploadedSize = probeSize(source)
        return {
          url: 'https://mmg.whatsapp.net/test',
          directPath: '/test/path',
          mediaKey: new Uint8Array(32).fill(1),
          fileSha256: new Uint8Array(32).fill(2),
          fileEncSha256: new Uint8Array(32).fill(3),
          fileLength: 1234,
          mediaKeyTimestamp: 1700000000,
          mimetype: options.mimetype
        }
      }
    }
  }
}

function makeCtx({ chatJid = groupJid, event, args = ['--layout'], download } = {}) {
  return {
    client: makeClient({ download }),
    event,
    args,
    chatJid,
    isGroup: true,
    logger: { warn: () => {} },
    reply: async (text) => { replies.push(text) }
  }
}

function reset() {
  sent.length = 0
  replies.length = 0
  uploads.length = 0
  uploadedSize = null
}

const bufferChat = '120363999999999999@g.us'
recordLayoutPhoto(photoEvent(bufferChat, 'b1', 'ALB1'))
recordLayoutPhoto(photoEvent(bufferChat, 'b2', 'ALB1'))
recordLayoutPhoto(photoEvent(bufferChat, 'b3', 'ALB1'))
const taken = takeLayoutPhotos(bufferChat, 'b2')
check(taken.length === 3, 'buffer: expected 3 photos for the album, got ' + taken.length)
check(taken.map((e) => e.event.key.id).join(',') === 'b1,b2,b3', 'buffer: expected album order b1,b2,b3')
check(taken.every((e) => e.content?.imageMessage !== undefined), 'buffer: expected the unwrapped image content stored')
check(takeLayoutPhotos(bufferChat, 'b2').length === 0, 'buffer: expected the photos to be consumed')

const wrappedChat = '120363121212121212@g.us'
function wrappedPhotoEvent(chatJid, id, albumId) {
  return {
    key: { remoteJid: chatJid, id, fromMe: false },
    message: {
      associatedChildMessage: {
        message: { imageMessage: { width: 800, height: 600, jpegThumbnail: new Uint8Array([1, 2, 3]) } }
      },
      messageContextInfo: {
        messageAssociation: {
          associationType: 1,
          parentMessageKey: { id: albumId, remoteJid: chatJid, fromMe: false }
        }
      }
    }
  }
}
for (let i = 1; i <= 4; i += 1) recordLayoutPhoto(wrappedPhotoEvent(wrappedChat, 'w' + i, 'ALBUM-W'))
const takenWrapped = takeLayoutPhotos(wrappedChat, 'w2')
check(takenWrapped.length === 4, 'buffer-wrapped: expected 4 wrapped album photos buffered, got ' + takenWrapped.length)
check(takenWrapped.every((e) => e.content?.imageMessage?.width === 800), 'buffer-wrapped: expected the image unwrapped from associatedChildMessage')
const takenByParent = takeLayoutPhotos(wrappedChat, 'ALBUM-W')
check(takenByParent.length === 0, 'buffer-wrapped: expected the photos to be consumed by the first take')
for (let i = 1; i <= 4; i += 1) recordLayoutPhoto(wrappedPhotoEvent(wrappedChat, 'v' + i, 'ALBUM-V'))
const byParent = takeLayoutPhotos(wrappedChat, 'ALBUM-V')
check(byParent.length === 4, 'buffer-parent: expected 4 photos taken by the album parent id, got ' + byParent.length)

const otherChat = '120363888888888888@g.us'
recordLayoutPhoto(photoEvent(otherChat, 'c1', 'ALB2'))
recordLayoutPhoto(photoEvent(otherChat, 'c2', 'ALB2'))
recordLayoutPhoto({ key: { remoteJid: otherChat, id: 'c3', fromMe: true }, message: { imageMessage: {} } })
recordLayoutPhoto({ key: { remoteJid: '6281234567890@s.whatsapp.net', id: 'c4', fromMe: false }, message: { imageMessage: {} } })
recordLayoutPhoto({ key: { remoteJid: otherChat, id: 'c5', fromMe: false }, message: { videoMessage: {} } })
const takenOther = takeLayoutPhotos(otherChat, null)
check(takenOther.length === 3, 'buffer: expected the 2 group photos plus the owner\'s own photo, got ' + takenOther.length)

const layoutChat = '120363666666666666@g.us'
for (let i = 1; i <= 4; i += 1) recordLayoutPhoto(photoEvent(layoutChat, 'p' + i, 'ALBUM-X'))
reset()
await swgc.execute(makeCtx({ chatJid: layoutChat, event: commandEvent(layoutChat, 'p2'), args: ['--layout', '--grid', '1', 'My', 'caption'] }))
check(sent.length === 1, 'layout-1: expected one image send, got ' + sent.length)
const imageMsg = sent[0]?.content.groupStatusMessageV2?.message?.imageMessage
check(imageMsg !== undefined, 'layout-1: expected an image message, not an album')
check(sent[0]?.content.groupStatusMessageV2?.message?.albumMessage === undefined, 'layout-1: expected no album message')
check(imageMsg?.width === 1080 && imageMsg?.height === 1920, 'layout-1: expected 1080x1920 collage dimensions')
check(imageMsg?.caption === 'My caption', 'layout-1: expected the caption on the collage')
check(imageMsg?.contextInfo?.isGroupStatus === true, 'layout-1: expected isGroupStatus')
check(uploads.length === 1, 'layout-1: expected one upload')
check(uploadedSize?.width === 1080 && uploadedSize?.height === 1920, 'layout-1: expected the uploaded file to be 1080x1920')
check(replies.at(-1) === 'Layout posted.', 'layout-1: expected the layout reply, got ' + replies.at(-1))

const fewChat = '120363555555555555@g.us'
for (let i = 1; i <= 3; i += 1) recordLayoutPhoto(photoEvent(fewChat, 'f' + i, 'ALBUM-FEW'))
reset()
await swgc.execute(makeCtx({ chatJid: fewChat, event: commandEvent(fewChat, 'f1'), args: ['--layout', '--grid', '1'] }))
check(sent.length === 0, 'layout-few: expected no sends for 3 photos on grid 1')
check(replies.at(-1) === 'Layout 1 needs 4 photos. Send 4 photos at once, then reply to one of them with .swgc --layout --grid 1.', 'layout-few: expected the 4-photo reply, got ' + replies.at(-1))

const halvesChat = '120363444444444444@g.us'
recordLayoutPhoto(photoEvent(halvesChat, 'h1', 'ALBUM-H'))
recordLayoutPhoto(photoEvent(halvesChat, 'h2', 'ALBUM-H'))
reset()
await swgc.execute(makeCtx({ chatJid: halvesChat, event: commandEvent(halvesChat, 'h1'), args: ['--layout', '--grid', '4'] }))
check(sent.length === 1, 'layout-4: expected one image send for 2 photos on grid 4, got ' + sent.length)
check(replies.at(-1) === 'Layout posted.', 'layout-4: expected the layout reply')

const sixChat = '120363333333333333@g.us'
for (let i = 1; i <= 6; i += 1) recordLayoutPhoto(photoEvent(sixChat, 's' + i, 'ALBUM-SIX'))
reset()
await swgc.execute(makeCtx({ chatJid: sixChat, event: commandEvent(sixChat, 's1'), args: ['--layout', '--grid', '6'] }))
check(sent.length === 1, 'layout-6: expected one image send for 6 photos on grid 6, got ' + sent.length)
check(replies.at(-1) === 'Layout posted.', 'layout-6: expected the layout reply')

const badGridChat = '120363222222222222@g.us'
reset()
await swgc.execute(makeCtx({ chatJid: badGridChat, event: commandEvent(badGridChat, 'x1'), args: ['--layout', '--grid', '9'] }))
check(sent.length === 0, 'layout-grid: expected no sends for grid 9')
check(replies.at(-1)?.startsWith('Unknown layout: 9. Layouts: '), 'layout-grid: expected the layouts list reply, got ' + replies.at(-1))

const videoChat = '120363111111111111@g.us'
reset()
await swgc.execute(makeCtx({ chatJid: videoChat, event: commandEvent(videoChat, 'v1', 'video'), args: ['--layout'] }))
check(sent.length === 0, 'layout-video: expected no sends for a video')
check(replies.at(-1) === 'Layout works with photos. Reply to a photo with .swgc --layout.', 'layout-video: expected the photos-only reply, got ' + replies.at(-1))

const emptyChat = '120363000000000000@g.us'
reset()
await swgc.execute(makeCtx({ chatJid: emptyChat, event: commandEvent(emptyChat, 'x1'), args: ['--layout'] }))
check(sent.length === 0, 'layout-0: expected no sends without photos')
check(replies.at(-1) === 'Layout 1 needs 4 photos. Send 4 photos at once, then reply to one of them with .swgc --layout --grid 1.', 'layout-0: expected the 4-photo reply, got ' + replies.at(-1))

const failChat = '120363121212121212@g.us'
for (let i = 1; i <= 4; i += 1) recordLayoutPhoto(photoEvent(failChat, 'd' + i, 'ALBUM-FAIL'))
const failingClient = makeClient()
failingClient.message.downloadToFile = async () => { throw new Error('gone') }
const failCtx = makeCtx({ chatJid: failChat, event: commandEvent(failChat, 'd1'), args: ['--layout', '--grid', '1'] })
failCtx.client = failingClient
reset()
await swgc.execute(failCtx)
check(sent.length === 0, 'layout-fail: expected no sends when a download fails')
check(replies.at(-1) === 'Could not download that media. It may have expired.', 'layout-fail: expected the download error reply, got ' + replies.at(-1))

function albumCommandEvent(chatJid, parentId) {
  return {
    key: { remoteJid: chatJid, id: 'cmdA', fromMe: false },
    message: {
      extendedTextMessage: {
        text: '.swgc --layout',
        contextInfo: { stanzaId: parentId, quotedMessage: { albumMessage: { expectedImageCount: 4 } } }
      }
    }
  }
}

const albumChat = '120363343434343434@g.us'
for (let i = 1; i <= 4; i += 1) recordLayoutPhoto(wrappedPhotoEvent(albumChat, 'a' + i, 'ALBUM-P'))
reset()
await swgc.execute(makeCtx({ chatJid: albumChat, event: albumCommandEvent(albumChat, 'ALBUM-P'), args: ['--layout', '--grid', '1'] }))
check(sent.length === 1, 'layout-album: expected one image send for a reply to the album parent, got ' + sent.length)
check(sent[0]?.content.groupStatusMessageV2?.message?.imageMessage !== undefined, 'layout-album: expected an image message')
check(replies.at(-1) === 'Layout posted.', 'layout-album: expected the layout reply, got ' + replies.at(-1))

function wrappedCommandEvent(chatJid, quotedId) {
  return {
    key: { remoteJid: chatJid, id: 'cmdW', fromMe: false },
    message: {
      extendedTextMessage: {
        text: '.swgc --layout',
        contextInfo: {
          stanzaId: quotedId,
          quotedMessage: { associatedChildMessage: { message: { imageMessage: { width: 800, height: 600 } } } }
        }
      }
    }
  }
}

const wrappedCmdChat = '120363565656565656@g.us'
for (let i = 1; i <= 4; i += 1) recordLayoutPhoto(wrappedPhotoEvent(wrappedCmdChat, 'k' + i, 'ALBUM-K'))
reset()
await swgc.execute(makeCtx({ chatJid: wrappedCmdChat, event: wrappedCommandEvent(wrappedCmdChat, 'k3'), args: ['--layout', '--grid', '1'] }))
check(sent.length === 1, 'layout-wrapped: expected one image send for a reply to a wrapped album child, got ' + sent.length)
check(replies.at(-1) === 'Layout posted.', 'layout-wrapped: expected the layout reply')

const bareGridChat = '120363787878787878@g.us'
for (let i = 1; i <= 4; i += 1) recordLayoutPhoto(photoEvent(bareGridChat, 'g' + i, 'ALBUM-G'))
reset()
await swgc.execute(makeCtx({ chatJid: bareGridChat, event: commandEvent(bareGridChat, 'g1'), args: ['--layout', 'grid', '1'] }))
check(sent.length === 1, 'layout-bare-grid: expected one image send for bare grid 1, got ' + sent.length)
check(sent[0]?.content.groupStatusMessageV2?.message?.imageMessage?.caption === undefined, 'layout-bare-grid: expected no caption from the bare grid words')
check(replies.at(-1) === 'Layout posted.', 'layout-bare-grid: expected the layout reply')

const plainAlbumChat = '120363909090909090@g.us'
reset()
await swgc.execute(makeCtx({ chatJid: plainAlbumChat, event: albumCommandEvent(plainAlbumChat, 'ALBUM-Z'), args: [] }))
check(sent.length === 0, 'layout-plain-album: expected no sends for plain .swgc on an album')
check(replies.at(-1) === 'That is an album of photos. Reply to one photo with .swgc, or use .swgc --layout for the whole album.', 'layout-plain-album: expected the album instruction reply, got ' + replies.at(-1))

const ownChat = '120363121314151617@g.us'
for (let i = 1; i <= 4; i += 1) recordLayoutPhoto(photoEvent(ownChat, 'o' + i, 'ALBUM-OWN', true))
reset()
await swgc.execute(makeCtx({ chatJid: ownChat, event: commandEvent(ownChat, 'o2'), args: ['--layout', '--grid', '1'] }))
check(sent.length === 1, 'layout-own: expected one image send for the owner\'s own 4 photos, got ' + sent.length)
check(replies.at(-1) === 'Layout posted.', 'layout-own: expected the layout reply, got ' + replies.at(-1))

const statusChat = '120363181920212223@g.us'
recordLayoutPhoto({
  key: { remoteJid: statusChat, id: 'st1', fromMe: true },
  message: { groupStatusMessageV2: { message: { imageMessage: { width: 1080, height: 1920 } } } }
})
recordLayoutPhoto(photoEvent(statusChat, 'sp1', null, true))
const takenStatus = takeLayoutPhotos(statusChat, null)
check(takenStatus.length === 1, 'buffer-status: expected only the chat photo, not the posted status, got ' + takenStatus.length)
check(takenStatus[0].event.key.id === 'sp1', 'buffer-status: expected the chat photo to be the one taken')

if (!process.exitCode) console.log('swgc-layout tests passed')
