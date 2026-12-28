#!/usr/bin/env node
import { writeFile } from 'node:fs/promises'
import { proto } from 'zapo-js'
import vh from '../plugins/vh.js'
import { buildHtmlEditMessage, buildHtmlMessage, isHtmlDocument } from '../src/htmlMessage.js'

function fail(message) {
  console.error('FAIL: ' + message)
  process.exitCode = 1
}

function check(condition, message) {
  if (!condition) fail(message)
}

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

check(isHtmlDocument({ mimetype: 'text/html' }), 'detect: mimetype only')
check(isHtmlDocument({ mimetype: 'text/html; charset=utf-8' }), 'detect: mimetype with charset')
check(isHtmlDocument({ mimetype: 'TEXT/HTML' }), 'detect: mimetype case')
check(isHtmlDocument({ fileName: 'page.html' }), 'detect: extension only')
check(isHtmlDocument({ fileName: 'PAGE.HTML', mimetype: 'application/octet-stream' }), 'detect: extension wins over generic mimetype')
check(isHtmlDocument({ fileName: 'page.html', mimetype: 'text/plain' }), 'detect: extension signal alone accepted')
check(!isHtmlDocument({ fileName: 'report.pdf', mimetype: 'application/pdf' }), 'detect: pdf refused')
check(!isHtmlDocument({ fileName: 'page.htm', mimetype: 'application/octet-stream' }), 'detect: htm without html mimetype refused')
check(!isHtmlDocument({ fileName: 'page.html.txt', mimetype: 'text/plain' }), 'detect: html in middle refused')
check(!isHtmlDocument({}), 'detect: empty document refused')
check(!isHtmlDocument(null), 'detect: null refused')
check(!isHtmlDocument({ mimetype: 'text/htmlx' }), 'detect: near mimetype refused')

const html = '<h1>Hello</h1><script>document.title = "x"</script>'
const message = buildHtmlMessage(html, 'page.html', '123@bot', 'fixed-response-id')
const rich = message.botForwardedMessage.message.richResponseMessage
check(deepEqual(Object.keys(message).sort(), ['botForwardedMessage', 'messageContextInfo']), 'shape: top level keys')
check(
  deepEqual(message.messageContextInfo, {
    botMetadata: {
      pluginMetadata: {},
      botRenderingConfigMetadata: {
        bloksVersioningId: 'b95615ba78ad09529ba5e8540450c3d35292592ccff1aaf72016b43cac22838b',
        pixelDensity: 2
      }
    }
  }),
  'shape: botMetadata exact'
)
check(rich.messageType === 1, 'shape: messageType standard')
check(deepEqual(rich.submessages, [{ messageType: 2, messageText: 'page.html' }]), 'shape: fallback submessage is filename')
check(
  deepEqual(rich.contextInfo, {
    isForwarded: true,
    forwardingScore: 1,
    forwardOrigin: 4,
    forwardedAiBotMessageInfo: { botJid: '123@bot' }
  }),
  'shape: contextInfo exact'
)
check(Buffer.isBuffer(rich.unifiedResponse.data), 'encoding: unifiedResponse.data is bytes')
const unifiedText = rich.unifiedResponse.data.toString('utf8')
check(unifiedText.startsWith('{"response_id":"fixed-response-id"'), 'encoding: plain JSON bytes, not base64')
const unified = JSON.parse(unifiedText)
check(
  deepEqual(unified, {
    response_id: 'fixed-response-id',
    sections: [
      {
        __typename: 'GenAIUnifiedResponseSection',
        view_model: {
          __typename: 'GenAISingleLayoutViewModel',
          primitive: {
            __typename: 'FOAHtmlPrimitiveDemoDONOTUSE',
            trusted_sources: [],
            payload: html
          }
        }
      }
    ]
  }),
  'shape: unified JSON exact'
)
check(buildHtmlMessage('  <p>x</p>\n', 'a.html', '123@bot').botForwardedMessage.message.richResponseMessage.unifiedResponse.data.toString('utf8').includes('"payload":"<p>x</p>"'), 'shape: payload trimmed like Plogme')
const generated = buildHtmlMessage(html, 'a.html', '123@bot')
const generatedId = JSON.parse(generated.botForwardedMessage.message.richResponseMessage.unifiedResponse.data.toString('utf8')).response_id
check(/^[0-9a-f-]{36}$/.test(generatedId), 'shape: response_id is a uuid')

const encoded = proto.Message.encode(message).finish()
const decoded = proto.Message.decode(encoded)
const decodedRich = decoded.botForwardedMessage.message.richResponseMessage
check(decodedRich.messageType === 1, 'proto: messageType roundtrip')
check(decodedRich.submessages[0].messageText === 'page.html', 'proto: fallback roundtrip')
check(Buffer.from(decodedRich.unifiedResponse.data).equals(rich.unifiedResponse.data), 'proto: unified bytes roundtrip')
check(decodedRich.contextInfo.forwardedAiBotMessageInfo.botJid === '123@bot', 'proto: botJid roundtrip')
check(decoded.messageContextInfo.botMetadata.botRenderingConfigMetadata.pixelDensity === 2, 'proto: rendering config roundtrip')
check(decoded.messageContextInfo.botMetadata.pluginMetadata != null, 'proto: pluginMetadata present')

const edit = buildHtmlEditMessage(message, '120363000000000000@g.us', 'MSGID1')
check(
  deepEqual(edit, {
    botForwardedMessage: {
      message: {
        protocolMessage: {
          key: { remoteJid: '120363000000000000@g.us', fromMe: true, id: 'MSGID1' },
          type: 14,
          editedMessage: message
        }
      }
    }
  }),
  'edit: exact Plogme replay shape'
)
const decodedEdit = proto.Message.decode(proto.Message.encode(edit).finish())
check(decodedEdit.botForwardedMessage.message.protocolMessage.type === 14, 'edit: type roundtrip')
check(decodedEdit.botForwardedMessage.message.protocolMessage.key.id === 'MSGID1', 'edit: key id roundtrip')
check(
  decodedEdit.botForwardedMessage.message.protocolMessage.editedMessage.botForwardedMessage.message.richResponseMessage.submessages[0].messageText === 'page.html',
  'edit: editedMessage is the original'
)

let downloadBytes = Buffer.from(html, 'utf8')
let downloadError = null
let sendError = null
let editError = null
let sentId = 'SENT1'
const sends = []
const replies = []
const client = {
  bot: { listBots: async () => [{ jid: '999@bot', fbidJid: '123@bot', isDefault: true }] },
  message: {
    downloadToFile: async (source, path) => {
      if (downloadError) throw downloadError
      await writeFile(path, downloadBytes)
    },
    send: async (jid, content, options) => {
      sends.push({ jid, content, options })
      if (sends.length === 1 && sendError) throw sendError
      if (sends.length === 2 && editError) throw editError
      return sentId ? { id: sentId } : {}
    }
  }
}

function reset() {
  sends.length = 0
  replies.length = 0
  downloadBytes = Buffer.from(html, 'utf8')
  downloadError = null
  sendError = null
  editError = null
  sentId = 'SENT1'
}

function makeCtx(message, chatJid = '6281234567890@s.whatsapp.net', args = []) {
  return {
    client,
    args,
    chatJid,
    isGroup: chatJid.endsWith('@g.us'),
    event: { key: { remoteJid: chatJid, id: 'CMD1' }, message },
    logger: { warn: () => {} },
    reply: async (text) => {
      replies.push(text)
    }
  }
}

function quotedDoc(document) {
  return {
    extendedTextMessage: {
      text: '.vh',
      contextInfo: { quotedMessage: { documentMessage: document } }
    }
  }
}

function payloadOf(send) {
  const data = send.content.botForwardedMessage.message.richResponseMessage.unifiedResponse.data
  return JSON.parse(Buffer.from(data).toString('utf8')).sections[0].view_model.primitive.payload
}

reset()
await vh.execute(makeCtx(quotedDoc({ fileName: 'page.html', mimetype: 'text/html' })))
check(replies.length === 0, 'plugin: quoted html sends without reply')
check(sends.length === 2, 'plugin: html send plus edit replay')
check(sends[0].jid === '6281234567890@s.whatsapp.net' && sends[0].options.quote.key.id === 'CMD1', 'plugin: first send quoted in chat')
check(payloadOf(sends[0]) === html, 'plugin: payload is document html')
check(sends[1].options === undefined, 'plugin: edit replay has no quote options')
check(sends[1].content.botForwardedMessage.message.protocolMessage.key.id === 'SENT1', 'plugin: edit targets returned id')
check(sends[1].content.botForwardedMessage.message.protocolMessage.editedMessage === sends[0].content, 'plugin: edit replays identical message object')

reset()
await vh.execute(makeCtx({ documentMessage: { fileName: 'game.html', mimetype: 'application/octet-stream', caption: '.vh' } }, '120363000000000000@g.us'))
check(sends.length === 2 && sends[0].jid === '120363000000000000@g.us', 'plugin: caption invocation in group, extension-only')
check(sends[0].content.botForwardedMessage.message.richResponseMessage.submessages[0].messageText === 'game.html', 'plugin: group fallback filename')

reset()
await vh.execute(makeCtx({ documentWithCaptionMessage: { message: { documentMessage: { fileName: 'wrapped.html', mimetype: 'text/html', caption: '.vh' } } } }))
check(sends.length === 2, 'plugin: documentWithCaption wrapper unwrapped')

reset()
await vh.execute(makeCtx(quotedDoc({ mimetype: 'text/html' })))
check(sends.length === 2, 'plugin: mimetype-only accepted')
check(sends[0].content.botForwardedMessage.message.richResponseMessage.submessages[0].messageText === 'document.html', 'plugin: fallback name when fileName missing')

reset()
downloadBytes = Buffer.from('<p>héllo 🌴 ünïcode</p>', 'utf8')
await vh.execute(makeCtx(quotedDoc({ fileName: 'u.html', mimetype: 'text/html' })))
check(payloadOf(sends[0]) === '<p>héllo 🌴 ünïcode</p>', 'plugin: unicode html intact')

reset()
const bigHtml = '<div>' + 'x'.repeat(1024 * 1024) + '</div>'
downloadBytes = Buffer.from(bigHtml, 'utf8')
await vh.execute(makeCtx(quotedDoc({ fileName: 'big.html', mimetype: 'text/html' })))
check(sends.length === 2 && payloadOf(sends[0]) === bigHtml, 'plugin: large file passes through uncapped')

reset()
await vh.execute(makeCtx({ conversation: '.vh' }))
check(replies.length === 1 && replies[0].includes('Reply to an .html document') && sends.length === 0, 'refusal: no quoted document once')

reset()
await vh.execute(makeCtx({
  extendedTextMessage: { text: '.vh', contextInfo: { quotedMessage: { imageMessage: { mimetype: 'image/jpeg' } } } }
}))
check(replies.length === 1 && sends.length === 0, 'refusal: quoted non-document once')

reset()
await vh.execute(makeCtx(quotedDoc({ fileName: 'report.pdf', mimetype: 'application/pdf' })))
check(replies.length === 1 && replies[0].includes('not HTML') && sends.length === 0, 'refusal: non-html document once')

reset()
await vh.execute(makeCtx({
  extendedTextMessage: {
    text: '.vh',
    contextInfo: { quotedMessage: { viewOnceMessageV2: { message: { documentMessage: { fileName: 's.html', mimetype: 'text/html' } } } } }
  }
}))
check(replies.length === 1 && replies[0].includes('View once') && sends.length === 0, 'refusal: quoted view once once')

reset()
await vh.execute(makeCtx({ documentMessage: { fileName: 's.html', mimetype: 'text/html', caption: '.vh', viewOnce: true } }))
check(replies.length === 1 && replies[0].includes('View once') && sends.length === 0, 'refusal: viewOnce flag once')

reset()
downloadBytes = Buffer.from('   \n\t ', 'utf8')
await vh.execute(makeCtx(quotedDoc({ fileName: 'empty.html', mimetype: 'text/html' })))
check(replies.length === 1 && replies[0].includes('empty') && sends.length === 0, 'refusal: whitespace-only file once')

reset()
downloadBytes = Buffer.alloc(0)
await vh.execute(makeCtx(quotedDoc({ fileName: 'empty.html', mimetype: 'text/html' })))
check(replies.length === 1 && replies[0].includes('empty') && sends.length === 0, 'refusal: zero-byte file once')

reset()
await vh.execute(makeCtx(quotedDoc({ fileName: 'page.html', mimetype: 'text/html' }), '120363415234971896@newsletter'))
check(replies.length === 1 && replies[0].includes('Channels do not support HTML') && sends.length === 0, 'refusal: channel once')

reset()
await vh.execute(makeCtx(quotedDoc({ fileName: 'page.html', mimetype: 'text/html' }), '6281234567890@s.whatsapp.net', ['extra']))
check(replies.length === 1 && replies[0].startsWith('Usage: .vh') && sends.length === 0, 'refusal: extra args once')

reset()
downloadError = new Error('gone')
await vh.execute(makeCtx(quotedDoc({ fileName: 'page.html', mimetype: 'text/html' })))
check(replies.length === 1 && replies[0].includes('Could not download') && sends.length === 0, 'refusal: download failure once')

reset()
sendError = new Error('relay failed')
await vh.execute(makeCtx(quotedDoc({ fileName: 'page.html', mimetype: 'text/html' })))
check(replies.length === 1 && replies[0].includes('Could not send') && sends.length === 1, 'refusal: send failure once, no edit attempted')

reset()
editError = new Error('edit failed')
await vh.execute(makeCtx(quotedDoc({ fileName: 'page.html', mimetype: 'text/html' })))
check(replies.length === 0 && sends.length === 2, 'plugin: edit replay failure stays silent after successful send')

reset()
sentId = null
await vh.execute(makeCtx(quotedDoc({ fileName: 'page.html', mimetype: 'text/html' })))
check(replies.length === 0 && sends.length === 1, 'plugin: missing returned id skips replay without error reply')

console.log('vh tests passed')
