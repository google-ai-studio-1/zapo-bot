import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import tvn from '../plugins/tvn.js'
import { computeWaveform, normalizeVoiceNote, waveformFromFile } from '../src/voiceNote.js'

const runFile = promisify(execFile)

function pcmFromInt16(values) {
  const buffer = Buffer.alloc(values.length * 2)
  values.forEach((value, i) => buffer.writeInt16LE(value, i * 2))
  return buffer
}

assert.deepEqual(
  [...computeWaveform(Buffer.alloc(128))],
  new Array(64).fill(0),
  'silence stays silent'
)

assert.deepEqual(
  [...computeWaveform(pcmFromInt16(new Array(6400).fill(1000)))],
  new Array(64).fill(100),
  'constant amplitude normalizes to full height'
)

const halfLoud = pcmFromInt16([
  ...new Array(3200).fill(1000),
  ...new Array(3200).fill(0)
])
assert.deepEqual(
  [...computeWaveform(halfLoud).slice(0, 32)],
  new Array(32).fill(100),
  'loud half is full height'
)
assert.deepEqual(
  [...computeWaveform(halfLoud).slice(32)],
  new Array(32).fill(0),
  'silent half is empty'
)

assert.deepEqual(
  [...computeWaveform(Buffer.alloc(0))],
  new Array(64).fill(0),
  'empty input gives an empty waveform'
)

const rounding = pcmFromInt16([3, 3, 2, 2, ...new Array(124).fill(0)])
assert.equal(computeWaveform(rounding)[0], 100)
assert.equal(computeWaveform(rounding)[1], 66, 'values are floored, not rounded')

const dir = await mkdtemp(join(tmpdir(), 'tvn-test-'))
try {
  const tonePath = join(dir, 'tone.wav')
  await runFile('ffmpeg', [
    '-y', '-nostdin', '-v', 'error',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-ac', '1', '-ar', '48000', tonePath
  ])
  const result = await waveformFromFile(tonePath)
  assert.equal(result.waveform.length, 64)
  assert.equal(Math.max(...result.waveform), 100)
  assert.equal(result.seconds, 2)

  const silencePath = join(dir, 'silence.wav')
  await runFile('ffmpeg', [
    '-y', '-nostdin', '-v', 'error',
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono:d=1',
    silencePath
  ])
  const silent = await waveformFromFile(silencePath)
  assert.deepEqual([...silent.waveform], new Array(64).fill(0), 'silent audio has a flat waveform')
  assert.equal(silent.seconds, 1)

  const emptyHeader = Buffer.alloc(44)
  emptyHeader.write('RIFF', 0)
  emptyHeader.writeUInt32LE(36, 4)
  emptyHeader.write('WAVE', 8)
  emptyHeader.write('fmt ', 12)
  emptyHeader.writeUInt32LE(16, 16)
  emptyHeader.writeUInt16LE(1, 20)
  emptyHeader.writeUInt16LE(1, 22)
  emptyHeader.writeUInt32LE(48000, 24)
  emptyHeader.writeUInt32LE(96000, 28)
  emptyHeader.writeUInt16LE(2, 32)
  emptyHeader.writeUInt16LE(16, 34)
  emptyHeader.write('data', 36)
  emptyHeader.writeUInt32LE(0, 40)
  const emptyPath = join(dir, 'empty.wav')
  await writeFile(emptyPath, emptyHeader)
  await assert.rejects(
    waveformFromFile(emptyPath),
    (error) => error.code === 'no-audio',
    'audio that decodes to nothing is rejected'
  )

  await assert.rejects(
    waveformFromFile(tonePath, '/nonexistent/ffmpeg'),
    (error) => error.code === 'ffmpeg-missing',
    'missing ffmpeg is reported with its own code'
  )

  const oggPath = join(dir, 'voice.ogg')
  await normalizeVoiceNote(tonePath, oggPath)
  const ogg = await readFile(oggPath)
  assert.equal(ogg.toString('latin1', 0, 4), 'OggS')

  const toneBytes = await readFile(tonePath)
  const sent = []
  const replies = []
  const ctx = {
    chatJid: '123@s.whatsapp.net',
    args: [],
    event: { message: { audioMessage: { mimetype: 'audio/ogg; codecs=opus', seconds: 2 } } },
    client: {
      message: {
        downloadToFile: async (source, path) => { await writeFile(path, toneBytes) },
        send: async (jid, content) => { sent.push({ jid, content }) }
      }
    },
    logger: { warn() {} },
    reply: async (text) => { replies.push(text) }
  }
  await tvn.execute(ctx)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].jid, '123@s.whatsapp.net')
  assert.equal(sent[0].content.type, 'audio')
  assert.equal(sent[0].content.ptt, true)
  assert.equal(sent[0].content.mimetype, 'audio/ogg; codecs=opus')
  assert.equal(sent[0].content.waveform.length, 64)
  assert.equal(Math.max(...sent[0].content.waveform), 100)
  assert.equal(sent[0].content.seconds, 2)
  assert.deepEqual(replies, [])

  sent.length = 0
  replies.length = 0
  ctx.event = {
    message: {
      extendedTextMessage: {
        contextInfo: { quotedMessage: { audioMessage: { mimetype: 'audio/mpeg', seconds: 2 } } }
      }
    }
  }
  await tvn.execute(ctx)
  assert.equal(sent.length, 1, 'quoted audio is converted too')

  sent.length = 0
  replies.length = 0
  ctx.event = { message: { conversation: 'hello' } }
  await tvn.execute(ctx)
  assert.deepEqual(replies, ['Reply to a voice note or audio file with .tvn.'])
  assert.equal(sent.length, 0)

  sent.length = 0
  replies.length = 0
  ctx.event = { message: { audioMessage: { mimetype: 'audio/ogg; codecs=opus' } } }
  ctx.client.message.downloadToFile = async (source, path) => {
    await writeFile(path, Buffer.from('not audio at all'))
  }
  await tvn.execute(ctx)
  assert.deepEqual(replies, ['That is not audio. Reply to a voice note or audio file with .tvn.'])
  assert.equal(sent.length, 0)

  ctx.client.message.downloadToFile = async (source, path) => { await writeFile(path, toneBytes) }
  ctx.client.group = {
    queryAllGroups: async () => [{ jid: '999@g.us', subject: 'Target Group' }]
  }
  ctx.args = ['999@g.us']
  ctx.event = { message: { audioMessage: { mimetype: 'audio/ogg; codecs=opus' } } }
  sent.length = 0
  replies.length = 0
  await tvn.execute(ctx)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].jid, '999@g.us')
  assert.deepEqual(replies, ['Voice note sent to Target Group.'])

  sent.length = 0
  replies.length = 0
  ctx.client.group.queryAllGroups = async () => []
  await tvn.execute(ctx)
  assert.equal(sent.length, 0)
  assert.deepEqual(replies, ['The bot is not a member of that group. Use .agc to see the groups it joined.'])

  sent.length = 0
  replies.length = 0
  ctx.args = ['not-a-jid']
  await tvn.execute(ctx)
  assert.equal(sent.length, 0)
  assert.deepEqual(replies, ['That is not a group JID, channel JID or a phone number. Use .agc for groups or .ach for channels the bot joined.'])

  sent.length = 0
  replies.length = 0
  ctx.args = ['62895700747718']
  ctx.event = { message: { audioMessage: { mimetype: 'audio/ogg; codecs=opus' } } }
  await tvn.execute(ctx)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].jid, '62895700747718@s.whatsapp.net')
  assert.deepEqual(replies, ['Voice note sent to 62895700747718.'])

  sent.length = 0
  replies.length = 0
  ctx.args = ['62895700747718@s.whatsapp.net']
  await tvn.execute(ctx)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].jid, '62895700747718@s.whatsapp.net')
  assert.deepEqual(replies, ['Voice note sent to 62895700747718.'])

  sent.length = 0
  replies.length = 0
  ctx.args = ['999@g.us', 'extra']
  await tvn.execute(ctx)
  assert.equal(sent.length, 0)
  assert.deepEqual(replies, ['Usage: .tvn [channel/group JID or phone number]. Reply to a voice note or audio file.'])
} finally {
  await rm(dir, { recursive: true, force: true })
}
