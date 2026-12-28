#!/usr/bin/env node
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import exportPlugin from '../plugins/export.js'
import { buildCodeMessage, tokenizeCode, CodeHighlightType } from '../src/codeMessage.js'

function fail(message) {
  console.error('FAIL: ' + message)
  process.exitCode = 1
}

function check(condition, message) {
  if (!condition) fail(message)
}

const sample = "import x from 'y'\n// note\nconst n = 42\nawait run(`hi ${n}`)\n"
const blocks = tokenizeCode(sample)
check(blocks.map((block) => block.codeContent).join('') === sample, 'tokenize: concatenation is exact')
check(blocks.some((block) => block.highlightType === CodeHighlightType.KEYWORD && block.codeContent === 'import'), 'tokenize: keyword')
check(blocks.some((block) => block.highlightType === CodeHighlightType.STRING && block.codeContent === "'y'"), 'tokenize: string')
check(blocks.some((block) => block.highlightType === CodeHighlightType.COMMENT && block.codeContent === '// note'), 'tokenize: comment')
check(blocks.some((block) => block.highlightType === CodeHighlightType.NUMBER && block.codeContent === '42'), 'tokenize: number')
check(blocks.some((block) => block.highlightType === CodeHighlightType.METHOD && block.codeContent === 'run'), 'tokenize: method')
check(tokenizeCode('').length === 0, 'tokenize: empty code')
const tricky = 'const s = "a\\"b" /* multi\nline */ const t = `x`'
check(tokenizeCode(tricky).map((block) => block.codeContent).join('') === tricky, 'tokenize: escapes and block comment exact')

const message = buildCodeMessage(sample, { language: 'javascript', title: 'demo.js', botJid: '123@bot', responseId: 'fixed-id' })
const rich = message.botForwardedMessage.message.richResponseMessage
check(rich.messageType === 1, 'shape: messageType standard')
check(rich.submessages.length === 2, 'shape: title and code submessages')
check(rich.submessages[0].messageType === 2 && rich.submessages[0].messageText === 'demo.js', 'shape: title submessage')
check(rich.submessages[1].messageType === 5, 'shape: code submessage type')
check(rich.submessages[1].codeMetadata.codeLanguage === 'javascript', 'shape: code language')
check(
  rich.submessages[1].codeMetadata.codeBlocks.map((block) => block.codeContent).join('') === sample,
  'shape: proto blocks exact'
)
const unified = JSON.parse(rich.unifiedResponse.data.toString('utf8'))
check(unified.response_id === 'fixed-id', 'shape: unified response id')
const codeSection = unified.sections.find(
  (section) => section.view_model.primitive.__typename === 'GenAICodeUXPrimitive'
)
check(Boolean(codeSection), 'shape: unified code primitive present')
check(codeSection.view_model.primitive.language === 'javascript', 'shape: unified language')
check(
  codeSection.view_model.primitive.code_blocks.map((block) => block.content).join('') === sample,
  'shape: unified blocks exact'
)
check(
  codeSection.view_model.primitive.code_blocks.every((block) =>
    ['DEFAULT', 'KEYWORD', 'METHOD', 'STRING', 'NUMBER', 'COMMENT'].includes(block.type)
  ),
  'shape: unified highlight type names'
)
check(rich.contextInfo.forwardedAiBotMessageInfo.botJid === '123@bot', 'shape: bot jid')

const dir = await mkdtemp(join(tmpdir(), 'export-test-'))
await writeFile(join(dir, 'demo.js'), sample)
await writeFile(join(dir, 'big.js'), 'const x = 1\n'.repeat(3000))

function makeCtx({ chatJid = '6281@s.whatsapp.net', args = ['demo'], plugins } = {}) {
  const sends = []
  const replies = []
  const ctx = {
    chatJid,
    args,
    event: { key: { remoteJid: chatJid, id: 'evt1' }, message: { conversation: '.export demo' } },
    plugins: plugins || new Map([['demo', { name: 'demo', file: 'demo.js' }], ['big', { name: 'big', file: 'big.js' }]]),
    pluginsDir: dir,
    logger: { warn: () => {} },
    client: {
      bot: { listBots: async () => [{ jid: '999@bot', fbidJid: '123@bot', isDefault: true }] },
      message: {
        send: async (jid, content, options) => {
          sends.push({ jid, content, options })
          return { id: `sent${sends.length}` }
        }
      }
    },
    reply: async (text) => replies.push(text)
  }
  return { ctx, sends, replies }
}

{
  const { ctx, sends, replies } = makeCtx()
  await exportPlugin.execute(ctx)
  check(replies.length === 0, 'plugin: no text reply on success')
  check(sends.length === 2, 'plugin: code block plus edit replay')
  check(Boolean(sends[0].content.botForwardedMessage), 'plugin: rich response wrapper, no document')
  check(sends[0].options?.quote === ctx.event, 'plugin: quotes command')
  const edit = sends[1].content.botForwardedMessage.message.protocolMessage
  check(edit.editedMessage === sends[0].content, 'plugin: edit replay identical content')
  check(edit.key.id === 'sent1', 'plugin: edit targets sent message')
}

{
  const { ctx, sends, replies } = makeCtx({ args: ['big'] })
  await exportPlugin.execute(ctx)
  const codeSends = sends.filter((send) => send.content.botForwardedMessage?.message?.richResponseMessage)
  check(codeSends.length === 1, 'plugin: oversized plugin sent as one code block, no invented cap')
  const joined = codeSends
    .map((send) => send.content.botForwardedMessage.message.richResponseMessage.submessages[1].codeMetadata.codeBlocks.map((block) => block.codeContent).join(''))
    .join('')
  check(joined === 'const x = 1\n'.repeat(3000), 'plugin: full code exact, never truncated')
  check(replies.length === 0, 'plugin: oversized has no text reply')
}

{
  const { ctx, sends, replies } = makeCtx({ chatJid: '123@newsletter' })
  await exportPlugin.execute(ctx)
  check(sends.length === 0, 'plugin: channel sends nothing')
  check(replies.length === 1 && replies[0].includes('Channels'), 'plugin: channel clean refusal')
}

{
  const { ctx, sends, replies } = makeCtx({ args: ['../index'] })
  await exportPlugin.execute(ctx)
  check(sends.length === 0 && replies.length === 1, 'plugin: traversal refused')
}

{
  const { ctx, sends, replies } = makeCtx({ args: ['nope'] })
  await exportPlugin.execute(ctx)
  check(sends.length === 0 && replies[0].includes('Unknown plugin'), 'plugin: unknown refused with list')
}

{
  const { ctx, sends, replies } = makeCtx({ args: ['ghost'], plugins: new Map([['ghost', { name: 'ghost', file: 'ghost.js' }]]) })
  await exportPlugin.execute(ctx)
  check(sends.length === 0 && replies.length === 1, 'plugin: unreadable file clean refusal')
}

if (!process.exitCode) console.log('export tests passed')
