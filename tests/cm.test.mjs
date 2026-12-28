import { writeFile } from 'node:fs/promises'
import cm from '../plugins/cm.js'
import { recordAlbumMedia } from '../src/albumMedia.js'

function check(condition, message) {
  if (!condition) {
    console.error('FAIL: ' + message)
    process.exitCode = 1
  }
}

const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xdb, 0, 0x43, 0])
const mp4 = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32])

function makeCtx({ args = [], message, chatJid = '6281@s.whatsapp.net', senderJid = '628777@s.whatsapp.net' } = {}) {
  const sends = []
  const replies = []
  const uploads = []
  const ctx = {
    client: {
      message: {
        send: async (jid, content, options) => { sends.push({ jid, content, options }); return { id: 's1' } },
        downloadToFile: async (source, path) => {
          await writeFile(path, source.videoMessage ? mp4 : jpg)
        },
        upload: async (path, options) => {
          uploads.push(options)
          return {
            url: 'u', directPath: 'd', mediaKey: new Uint8Array([1]),
            fileSha256: new Uint8Array([2]), fileEncSha256: new Uint8Array([3]),
            fileLength: 10, mediaKeyTimestamp: 1, mimetype: options.mimetype
          }
        }
      }
    },
    args,
    chatJid,
    senderJid,
    senderJids: [senderJid],
    event: { key: { remoteJid: chatJid, id: 'cmd1' }, message: message ?? { conversation: '.cm ' + args.join(' ') } },
    logger: { warn: () => {} },
    reply: async (text) => { replies.push(text) }
  }
  return { ctx, sends, replies, uploads }
}

function albumEvent(chatJid, id, kind) {
  return {
    key: { remoteJid: chatJid, id },
    message: {
      messageContextInfo: { messageAssociation: { parentMessageKey: { id: 'album1' } } },
      ...(kind === 'photo'
        ? { imageMessage: { mimetype: 'image/jpeg', width: 100, height: 80 } }
        : { videoMessage: { mimetype: 'video/mp4', width: 100, height: 80, seconds: 5 } })
    }
  }
}

const chatJid = '6281@s.whatsapp.net'
recordAlbumMedia(albumEvent(chatJid, 'm1', 'photo'))
recordAlbumMedia(albumEvent(chatJid, 'm2', 'video'))

const save = makeCtx({
  args: ['save'],
  message: { extendedTextMessage: { text: '.cm save', contextInfo: { stanzaId: 'album1' } } }
})
await cm.execute(save.ctx)
check(save.replies.at(-1)?.includes('Saved 2 card media'), 'save: expected 2 saved media, got ' + save.replies.at(-1))

const set1 = makeCtx({ args: '1 Blue mug --reply Want it --url See Details https://example.com/blue --footer Shop'.split(' ') })
await cm.execute(set1.ctx)
check(set1.replies.at(-1) === 'Card 1 set.', 'set1: expected confirmation, got ' + set1.replies.at(-1))
const set2 = makeCtx({ args: '2 Red mug --copy Copy Code SAVE10 --call Call Me 628123'.split(' ') })
await cm.execute(set2.ctx)
check(set2.replies.at(-1) === 'Card 2 set.', 'set2: expected confirmation, got ' + set2.replies.at(-1))
const outOfRange = makeCtx({ args: '3 Nope'.split(' ') })
await cm.execute(outOfRange.ctx)
check(outOfRange.replies.at(-1)?.includes('Card 3 does not exist'), 'range: expected refusal, got ' + outOfRange.replies.at(-1))

const send = makeCtx({ args: 'send Our picks'.split(' ') })
await cm.execute(send.ctx)
check(send.sends.length === 1, 'send: expected one carousel send, replies: ' + send.replies.join(' / '))
const interactive = send.sends[0]?.content?.interactiveMessage
check(interactive?.body?.text === 'Our picks', 'send: expected body text')
check(interactive?.carouselMessage?.messageVersion === 1, 'send: expected carousel messageVersion 1')
check(interactive?.carouselMessage?.carouselCardType === 1, 'send: expected HSCROLL_CARDS')
check(interactive?.carouselMessage?.cards?.length === 2, 'send: expected 2 cards')
const card1 = interactive.carouselMessage.cards[0]
check(Boolean(card1.header.imageMessage), 'card1: expected image header')
check(card1.header.hasMediaAttachment === true, 'card1: expected hasMediaAttachment')
check(card1.body.text === 'Blue mug', 'card1: expected body')
check(card1.footer.text === 'Shop', 'card1: expected footer')
check(card1.nativeFlowMessage.messageVersion === 1, 'card1: expected nativeFlow messageVersion 1')
check(card1.nativeFlowMessage.buttons[0].name === 'quick_reply', 'card1: expected quick_reply button')
check(JSON.parse(card1.nativeFlowMessage.buttons[0].buttonParamsJson).display_text === 'Want it', 'card1: expected quick_reply text')
check(card1.nativeFlowMessage.buttons[1].name === 'cta_url', 'card1: expected cta_url button')
const card2 = interactive.carouselMessage.cards[1]
check(Boolean(card2.header.videoMessage), 'card2: expected video header')
check(card2.nativeFlowMessage.buttons[0].name === 'cta_copy', 'card2: expected cta_copy button')
check(JSON.parse(card2.nativeFlowMessage.buttons[0].buttonParamsJson).copy_code === 'SAVE10', 'card2: expected copy code')
check(card2.nativeFlowMessage.buttons[1].name === 'cta_call', 'card2: expected cta_call button')
const biz = send.sends[0].options.customNodes[0]
check(biz.tag === 'biz' && biz.content[0].tag === 'interactive', 'send: expected biz interactive node')
check(biz.content[0].content[0].attrs.v === '9' && biz.content[0].content[0].attrs.name === 'mixed', 'send: expected native_flow v9 mixed')
check(send.uploads[0].type === 'image' && send.uploads[1].type === 'video', 'send: expected image then video upload')

const again = makeCtx({ args: 'send Again'.split(' ') })
await cm.execute(again.ctx)
check(again.sends.length === 0, 'session cleared: expected no send without saved media')
check(again.replies.at(-1)?.includes('No saved card media'), 'session cleared: expected no-media reply, got ' + again.replies.at(-1))

const channel = makeCtx({ args: ['Hi'], chatJid: '123@newsletter' })
await cm.execute(channel.ctx)
check(channel.replies.at(-1)?.includes('Channels do not support carousel'), 'channel: expected clean refusal')

recordAlbumMedia(albumEvent(chatJid, 'm3', 'photo'))
recordAlbumMedia(albumEvent(chatJid, 'm4', 'photo'))
recordAlbumMedia(albumEvent(chatJid, 'm5', 'photo'))
const save3 = makeCtx({
  args: ['save'],
  message: { extendedTextMessage: { text: '.cm save', contextInfo: { stanzaId: 'album1' } } }
})
await cm.execute(save3.ctx)
check(save3.replies.at(-1)?.includes('Saved 5 card media'), 'save3: expected 5 saved media, got ' + save3.replies.at(-1))

const bad = makeCtx({ args: '1 Card --url Details notaurl'.split(' ') })
await cm.execute(bad.ctx)
check(bad.replies.at(-1)?.includes('not a link') || bad.replies.at(-1)?.includes('Usage: --url'), 'bad url: expected refusal, got ' + bad.replies.at(-1))

for (const line of [
  '1 Skill video Stickman 4K --reply Mau Stickman --footer BOWO Store',
  '2 Skill video Low Poly 4K --reply Mau Low Poly --footer BOWO Store',
  '3 Jasa daftar akun Muse AI 1K --url Chat BOWO https://wa.me/6283874803764 --footer BOWO Store'
]) {
  const set = makeCtx({ args: line.split(' ') })
  await cm.execute(set.ctx)
  check(set.replies.at(-1)?.startsWith('Card '), 'multi set: expected confirmation for ' + line + ', got ' + set.replies.at(-1))
}
const multi = makeCtx({ args: 'send Pilih produknya'.split(' ') })
await cm.execute(multi.ctx)
check(multi.sends.length === 1, 'multi: expected one carousel send, replies: ' + multi.replies.join(' / '))
const multiCards = multi.sends[0]?.content?.interactiveMessage?.carouselMessage?.cards ?? []
check(multiCards[0]?.body?.text === 'Skill video Stickman 4K', 'multi card1: expected body, got ' + multiCards[0]?.body?.text)
check(JSON.parse(multiCards[0].nativeFlowMessage.buttons[0].buttonParamsJson).display_text === 'Mau Stickman', 'multi card1: expected reply text Mau Stickman')
check(multiCards[0]?.footer?.text === 'BOWO Store', 'multi card1: expected footer BOWO Store, got ' + multiCards[0]?.footer?.text)
check(JSON.parse(multiCards[1].nativeFlowMessage.buttons[0].buttonParamsJson).display_text === 'Mau Low Poly', 'multi card2: expected reply text Mau Low Poly')
const urlParams = JSON.parse(multiCards[2].nativeFlowMessage.buttons[0].buttonParamsJson)
check(urlParams.display_text === 'Chat BOWO', 'multi card3: expected url text Chat BOWO, got ' + urlParams.display_text)
check(urlParams.url === 'https://wa.me/6283874803764', 'multi card3: expected wa.me url, got ' + urlParams.url)

console.log('cm tests done')
