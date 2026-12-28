import { copyFileSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadPlugins } from '../src/plugins.js'
import { openBotDatabase } from '../src/database.js'
import { createAccessChecker } from '../src/access.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const plugins = await loadPlugins(join(root, 'plugins'))
console.log('loaded:', [...plugins.keys()].join(','))

const sent = []
function makeClient(overrides = {}) {
  return {
    message: {
      send: async (jid, content, options) => {
        sent.push({ jid, content, options })
        return { id: 'test' }
      },
      downloadToFile: async (source, path) => {
        copyFileSync('/tmp/zapo-bot-test/sample.mp4', path)
      },
      ...overrides
    }
  }
}

rmSync('/tmp/zapo-bot-test/plugins.sqlite', { force: true })
const db = openBotDatabase('/tmp/zapo-bot-test/plugins.sqlite')
const ownerJid = '6281234567890@s.whatsapp.net'
const access = createAccessChecker(db, () => new Set([ownerJid]))
const quietLogger = { info: () => {}, warn: () => {}, error: () => {} }

function makeCtx({ args = [], isOwner = true, isGroup = false, chatJid = ownerJid, message = {}, client = makeClient() }) {
  const event = { key: { remoteJid: chatJid, id: '1', fromMe: false, isGroup }, message }
  return {
    client,
    db,
    event,
    args,
    chatJid,
    senderJid: ownerJid,
    isGroup,
    isOwner,
    ownerJid,
    plugins,
    pluginsDir: join(root, 'plugins'),
    logger: quietLogger,
    reply: async (text) => {
      sent.push({ reply: text })
    }
  }
}

await plugins.get('export').execute(makeCtx({ args: ['../index'] }))
console.log('export traversal reply:', sent.at(-1).reply)
await plugins.get('export').execute(makeCtx({ args: ['nope'] }))
console.log('export unknown reply:', sent.at(-1).reply)
await plugins.get('export').execute(makeCtx({ args: ['swhd'] }))
console.log('export swhd sent:', JSON.stringify(sent.at(-1).content))

await plugins.get('self').execute(makeCtx({ args: ['on'] }))
console.log('self mode after on:', await db.getSelfMode())
await plugins.get('self').execute(makeCtx({ args: ['off'] }))
console.log('self mode after off:', await db.getSelfMode())
await plugins.get('self').execute(makeCtx({ args: ['on'], isOwner: false }))
console.log('self non-owner reply:', sent.at(-1).reply, '| mode still:', await db.getSelfMode())

await plugins.get('allow').execute(
  makeCtx({ isGroup: true, chatJid: '123-456@g.us', message: { conversation: '.allow' } })
)
console.log('allows after group allow:', JSON.stringify(await db.listAllows()))
await plugins.get('allow').execute(
  makeCtx({
    isGroup: true,
    chatJid: '123-456@g.us',
    message: {
      extendedTextMessage: {
        text: '.allow @628999888777',
        contextInfo: { mentionedJid: ['628999888777@s.whatsapp.net'] }
      }
    }
  })
)
console.log('allows after mention allow:', JSON.stringify(await db.listAllows()))

await plugins.get('menu').execute(makeCtx({}))
const list = sent.at(-1).content.listMessage
console.log('menu list:', list.title, '| rows:', list.sections[0].rows.map((row) => row.rowId).join(','))
const menuCtx = makeCtx({})
await plugins.get('menu').handleSelect(menuCtx, 'cmd:swhd')
console.log('menu select reply:', JSON.stringify(sent.at(-1).reply))

const swhdCtx = makeCtx({
  message: { documentMessage: { fileName: 'clip.mp4', mimetype: 'video/mp4' }, caption: '.swhd' }
})
await plugins.get('swhd').execute(swhdCtx)
console.log('swhd video sent:', JSON.stringify(sent.at(-1).content))
const textClient = makeClient({
  downloadToFile: async (source, path) => {
    copyFileSync('/tmp/zapo-bot-test/sample.txt', path)
  }
})
const swhdTextCtx = makeCtx({
  client: textClient,
  message: { documentMessage: { fileName: 'notes.txt', mimetype: 'text/plain' } }
})
await plugins.get('swhd').execute(swhdTextCtx)
console.log('swhd non-video reply:', sent.at(-1).reply)

await db.setSelfMode('on')
console.log(
  'self on, stranger canRun:',
  await access.canRun('6280000000000@s.whatsapp.net', '123-456@g.us', true),
  '| owner canRun:',
  await access.canRun(ownerJid, '123-456@g.us', true)
)
await db.setSelfMode('off')
console.log(
  'self off, allowed group stranger canRun:',
  await access.canRun('6280000000000@s.whatsapp.net', '123-456@g.us', true),
  '| random group canRun:',
  await access.canRun('6280000000000@s.whatsapp.net', '999-888@g.us', true)
)
await db.close()
console.log('plugins test done')
