import { writeFile } from 'node:fs/promises'
import usw from '../plugins/usw.js'

function check(condition, message) {
  if (!condition) {
    console.error('FAIL: ' + message)
    process.exitCode = 1
  }
}

const png = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1])

function makeCtx({ args = ['halo'], message = { conversation: '.usw halo' }, chatJid = '6281@s.whatsapp.net' } = {}) {
  const sends = []
  const notices = []
  const replies = []
  const privacySets = []
  const ctx = {
    client: {
      getCredentials: () => ({ meJid: '628999@s.whatsapp.net', meLid: '111@lid' }),
      group: {
        queryAllGroups: async () => [{
          participants: [
            { jid: '628999@s.whatsapp.net' },
            { jid: '222@lid', phoneNumber: '628123@s.whatsapp.net' },
            { jid: '628456@s.whatsapp.net' }
          ]
        }]
      },
      message: {
        send: async (jid, content, options) => { notices.push({ jid, content, options }); return { id: 'n1' } },
        downloadToFile: async (source, path) => { await writeFile(path, png) },
        upload: async (path, options) => ({ url: 'u', directPath: 'd', mediaKey: new Uint8Array(), mimetype: options.mimetype })
      },
      chat: {
        sync: async () => ({ collections: [{ collection: 'regular_high', mutations: [{ index: '["status_privacy"]', value: { statusPrivacy: { mode: 4, customLists: [{ listId: 'lama', name: 'Lama', emoji: '⭐', isSelected: true, userJid: ['628111@s.whatsapp.net'] }] } } }] }] }),
        set: async (input) => { privacySets.push(input) }
      },
      status: {
        send: async (input) => { sends.push(input); return { id: 's1' } }
      }
    },
    args,
    chatJid,
    senderJids: ['628777@s.whatsapp.net'],
    event: { key: { remoteJid: chatJid, id: '1' }, message },
    logger: { warn: () => {} },
    reply: async (text) => { replies.push(text) }
  }
  return { ctx, sends, notices, replies, privacySets }
}

const text = makeCtx()
await usw.execute(text.ctx)
check(text.sends.length === 1, 'text: expected one status send')
check(text.sends[0].content.extendedTextMessage.text === 'halo', 'text: expected status text')
check(text.sends[0].recipients.includes('222@lid'), 'text: expected group participant recipient')
check(text.sends[0].recipients.includes('628777@s.whatsapp.net'), 'text: expected sender recipient')
check(!text.sends[0].recipients.includes('628999@s.whatsapp.net'), 'text: self excluded from recipients')
check(text.replies.at(-1) === 'Status uploaded.', 'text: expected success reply')

const custom = makeCtx({ args: ['halo', '--customlist', 'Keluarga', '🏠'] })
await usw.execute(custom.ctx)
const meta = custom.sends[0].content.extendedTextMessage.contextInfo.statusAudienceMetadata
check(meta.audienceType === 2 && meta.listName === 'Keluarga' && meta.listEmoji === '🏠', 'customlist: expected audience metadata')
check(custom.sends[0].statusSetting === 'customlist', 'customlist: expected statusSetting customlist so the meta node matches the audience metadata')
check(text.sends[0].statusSetting === undefined, 'text: expected no statusSetting without customlist')
check(custom.privacySets.length === 1, 'customlist: expected one statusPrivacy registration before send')
check(custom.privacySets[0].schema === 'StatusPrivacy' && custom.privacySets[0].mode === 4, 'customlist: expected StatusPrivacy mode CUSTOM_LIST')
const registered = custom.privacySets[0].customLists.find((list) => list.name === 'Keluarga')
check(registered && registered.emoji === '🏠' && registered.isSelected === true && registered.listId, 'customlist: expected registered list with name, emoji, selected, listId')
check(registered.userJid.includes('222@lid'), 'customlist: expected recipients as list members')
const preserved = custom.privacySets[0].customLists.find((list) => list.listId === 'lama')
check(preserved && preserved.isSelected === false, 'customlist: expected existing list preserved and deselected')
check(text.privacySets.length === 0, 'text: expected no registration without customlist')

const customQuoted = makeCtx({
  args: ['--customlist', 'test', '🗿'],
  message: { extendedTextMessage: { text: '.usw --customlist test 🗿', contextInfo: { quotedMessage: { conversation: 'quoted words' } } } }
})
await usw.execute(customQuoted.ctx)
check(customQuoted.sends.length === 1, 'customlist quoted: expected one status send')
check(customQuoted.sends[0].statusSetting === 'customlist', 'customlist quoted: expected statusSetting customlist')
check(customQuoted.sends[0].content.extendedTextMessage.contextInfo.statusAudienceMetadata.listName === 'test', 'customlist quoted: expected list name test')
check(customQuoted.replies.at(-1) === 'Status uploaded.', 'customlist quoted: expected success reply')

const quotedText = makeCtx({
  args: [],
  message: { extendedTextMessage: { text: '.usw', contextInfo: { quotedMessage: { conversation: 'quoted words' } } } }
})
await usw.execute(quotedText.ctx)
check(quotedText.sends[0].content.extendedTextMessage.text === 'quoted words', 'quoted text: expected quoted text as status')

const image = makeCtx({
  args: ['new caption'],
  chatJid: '120363123@newsletter',
  message: {
    extendedTextMessage: {
      text: '.usw new caption',
      contextInfo: { quotedMessage: { imageMessage: { caption: 'old caption', width: 10, height: 10, mimetype: 'image/png' } } }
    }
  }
})
await usw.execute(image.ctx)
check(image.sends[0].content.imageMessage.caption === 'new caption', 'image: expected caption override')
check(image.replies.at(-1) === 'Status uploaded.', 'image: expected success reply in channel')

const audio = makeCtx({
  args: [],
  message: {
    extendedTextMessage: {
      text: '.usw',
      contextInfo: { quotedMessage: { audioMessage: { ptt: true, seconds: 3, mimetype: 'audio/ogg' } } }
    }
  }
})
await usw.execute(audio.ctx)
check(Boolean(audio.sends[0].content.audioMessage), 'voice note: expected audio status')
check(audio.sends[0].content.audioMessage.ptt === true, 'voice note: expected ptt preserved')

const empty = makeCtx({ args: [], message: { conversation: '.usw' } })
await usw.execute(empty.ctx)
check(empty.sends.length === 0, 'empty: expected no send')

const tagged = makeCtx({ args: ['halo', '--tag', '120363123456789012@g.us'] })
await usw.execute(tagged.ctx)
const mentioned = tagged.sends[0].options.customNodes[0].content[0].content
check(mentioned[0].tag === 'to' && mentioned[0].attrs.jid === '120363123456789012@g.us', 'tag: expected mentioned_users node with the group jid')
check(tagged.notices.length === 1 && tagged.notices[0].jid === '120363123456789012@g.us', 'tag: expected one notice to the group')
const noticeProto = tagged.notices[0].content.groupStatusMentionMessage.message.protocolMessage
check(noticeProto.type === 25 && noticeProto.key.remoteJid === 'status@broadcast' && noticeProto.key.id === 's1', 'tag: expected STATUS_MENTION_MESSAGE notice with the status key')
check(tagged.notices[0].options.customNodes[0].attrs.is_group_status_mention === 'true', 'tag: expected is_group_status_mention meta')
check(tagged.replies.at(-1) === 'Status uploaded.', 'tag: expected success reply')

const userTagged = makeCtx({ args: ['halo', '--tag', '6281234567890', '--tag', '120363123456789012@g.us'] })
await usw.execute(userTagged.ctx)
const userMentioned = userTagged.sends[0].options.customNodes[0].content[0].content
check(userMentioned.length === 2, 'user tag: expected both targets in mentioned_users')
check(userTagged.notices.length === 2, 'user tag: expected notices to user and group')
const userNotice = userTagged.notices[0]
check(userNotice.jid === '6281234567890@s.whatsapp.net', 'user tag: expected notice to the user')
check(userNotice.content.statusMentionMessage.message.protocolMessage.type === 25, 'user tag: expected statusMentionMessage wrapper')
check(userNotice.options.customNodes[0].attrs.is_status_mention === 'true', 'user tag: expected is_status_mention meta')

const badTag = makeCtx({ args: ['halo', '--tag', '120363123@newsletter'] })
await usw.execute(badTag.ctx)
check(badTag.sends.length === 0, 'bad tag: expected no send for a channel jid')

if (!process.exitCode) console.log('usw tests passed')
