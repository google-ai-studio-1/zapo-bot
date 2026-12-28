import jcPlugin from '../plugins/jc.js'

function fail(message) {
  console.error('FAIL: ' + message)
  process.exitCode = 1
}

function check(condition, message) {
  if (!condition) fail(message)
}

const code = '0029VaAbCdEfGhIjKlMn12'
const channelJid = '120363123456789012@newsletter'
const name = 'Test Channel'

function makeCtx({ args, fetch, follow } = {}) {
  const calls = { fetch: [], follow: [] }
  const replies = []
  const client = {
    newsletter: {
      fetchByInvite: async (c) => {
        calls.fetch.push(c)
        return fetch(c)
      },
      follow: async (jid) => {
        calls.follow.push(jid)
        return follow(jid)
      }
    }
  }
  const ctx = {
    client,
    event: { key: { remoteJid: '6281234567890@s.whatsapp.net', id: '1', fromMe: false, isGroup: false }, message: {} },
    args,
    chatJid: '6281234567890@s.whatsapp.net',
    senderJid: '6281234567890@s.whatsapp.net',
    isGroup: false,
    logger: { warn: () => {} },
    reply: async (text) => { replies.push(text) }
  }
  return { ctx, calls, replies }
}

const okFetch = async () => ({ jid: channelJid, name, viewerRole: 'GUEST' })
const okFollow = async () => {}

const joined = makeCtx({ args: ['https://whatsapp.com/channel/' + code], fetch: okFetch, follow: okFollow })
await jcPlugin.execute(joined.ctx)
check(joined.calls.fetch[0] === code, 'joined: expected the fetch with the code from the url')
check(joined.calls.follow[0] === channelJid, 'joined: expected the follow with the channel jid')
check(joined.replies.at(-1) === 'Joined ' + name + '.', 'joined: expected the joined reply, got ' + joined.replies.at(-1))

const bare = makeCtx({ args: [code], fetch: okFetch, follow: okFollow })
await jcPlugin.execute(bare.ctx)
check(bare.calls.fetch[0] === code, 'bare: expected a bare code to work')
check(bare.replies.at(-1) === 'Joined ' + name + '.', 'bare: expected the joined reply')

const wwwForm = makeCtx({ args: ['https://www.whatsapp.com/channel/' + code], fetch: okFetch, follow: okFollow })
await jcPlugin.execute(wwwForm.ctx)
check(wwwForm.calls.fetch[0] === code, 'www: expected the www url form to work')

const postLink = makeCtx({ args: ['https://whatsapp.com/channel/' + code + '/245'], fetch: okFetch, follow: okFollow })
await jcPlugin.execute(postLink.ctx)
check(postLink.calls.fetch[0] === code, 'post-link: expected only the channel code, not the post number')
check(postLink.replies.at(-1) === 'Joined ' + name + '.', 'post-link: expected the joined reply')

const noArgs = makeCtx({ args: [], fetch: okFetch, follow: okFollow })
await jcPlugin.execute(noArgs.ctx)
check(noArgs.calls.fetch.length === 0 && noArgs.calls.follow.length === 0, 'no-args: expected no calls without a link')
check(noArgs.replies.at(-1) === 'Send the channel link: .jc https://whatsapp.com/channel/<code>', 'no-args: expected the usage reply, got ' + noArgs.replies.at(-1))

const changedLink = makeCtx({ args: ['https://wa.me/channel/' + code], fetch: okFetch, follow: okFollow })
await jcPlugin.execute(changedLink.ctx)
check(changedLink.calls.fetch[0] === code, 'changed-link: expected the code from a link with a different host')
check(changedLink.replies.at(-1) === 'Joined ' + name + '.', 'changed-link: expected the joined reply')

const badText = makeCtx({ args: ['hello'], fetch: async () => { throw new Error('newsletter fetch returned no envelope') }, follow: okFollow })
await jcPlugin.execute(badText.ctx)
check(badText.calls.fetch[0] === 'hello', 'bad-text: expected the word to reach the server for validation')
check(badText.calls.follow.length === 0, 'bad-text: expected no follow for a bad code')
check(badText.replies.at(-1) === 'That channel link is invalid or expired. Ask the channel admin for a fresh link.', 'bad-text: expected the invalid reply, got ' + badText.replies.at(-1))

const badFetch = makeCtx({ args: ['https://whatsapp.com/channel/' + code], fetch: async () => { throw new Error('newsletter fetch returned no envelope') }, follow: okFollow })
await jcPlugin.execute(badFetch.ctx)
check(badFetch.calls.follow.length === 0, 'bad-fetch: expected no follow when the fetch finds nothing')
check(badFetch.replies.at(-1) === 'That channel link is invalid or expired. Ask the channel admin for a fresh link.', 'bad-fetch: expected the invalid reply, got ' + badFetch.replies.at(-1))

const fetchFails = makeCtx({ args: ['https://whatsapp.com/channel/' + code], fetch: async () => { throw new Error('timeout') }, follow: okFollow })
await jcPlugin.execute(fetchFails.ctx)
check(fetchFails.calls.follow.length === 0, 'fetch-fails: expected no follow when the lookup fails')
check(fetchFails.replies.at(-1).startsWith('Could not look up that channel ('), 'fetch-fails: expected the lookup failure reply, got ' + fetchFails.replies.at(-1))
check(fetchFails.replies.at(-1).includes('timeout'), 'fetch-fails: expected the error in the reply')

const noJid = makeCtx({ args: ['https://whatsapp.com/channel/' + code], fetch: async () => ({ name }), follow: okFollow })
await jcPlugin.execute(noJid.ctx)
check(noJid.calls.follow.length === 0, 'no-jid: expected no follow without a channel jid')
check(noJid.replies.at(-1) === 'That channel link is invalid or expired. Ask the channel admin for a fresh link.', 'no-jid: expected the invalid reply')

const alreadyFollowing = makeCtx({ args: ['https://whatsapp.com/channel/' + code], fetch: async () => ({ jid: channelJid, name, viewerRole: 'SUBSCRIBER' }), follow: okFollow })
await jcPlugin.execute(alreadyFollowing.ctx)
check(alreadyFollowing.calls.follow.length === 0, 'already-following: expected no follow when already subscribed')
check(alreadyFollowing.replies.at(-1) === 'The bot already follows ' + name + '.', 'already-following: expected the already-follows reply, got ' + alreadyFollowing.replies.at(-1))

const noName = makeCtx({ args: ['https://whatsapp.com/channel/' + code], fetch: async () => ({ jid: channelJid, viewerRole: 'GUEST' }), follow: okFollow })
await jcPlugin.execute(noName.ctx)
check(noName.replies.at(-1) === 'Joined ' + channelJid + '.', 'no-name: expected the channel jid as fallback, got ' + noName.replies.at(-1))

const conflict = makeCtx({ args: ['https://whatsapp.com/channel/' + code], fetch: okFetch, follow: async () => { throw new Error('JoinNewsletter failed (409: conflict)') } })
await jcPlugin.execute(conflict.ctx)
check(conflict.replies.at(-1) === 'The bot already follows ' + name + '.', 'conflict: expected the already-follows reply, got ' + conflict.replies.at(-1))

const notFound = makeCtx({ args: ['https://whatsapp.com/channel/' + code], fetch: okFetch, follow: async () => { throw new Error('JoinNewsletter failed (404: not-found)') } })
await jcPlugin.execute(notFound.ctx)
check(notFound.replies.at(-1) === 'That channel link is invalid or expired. Ask the channel admin for a fresh link.', 'not-found: expected the invalid reply, got ' + notFound.replies.at(-1))

const failed = makeCtx({ args: ['https://whatsapp.com/channel/' + code], fetch: okFetch, follow: async () => { throw new Error('JoinNewsletter failed (500: internal-error)') } })
await jcPlugin.execute(failed.ctx)
check(failed.replies.at(-1).startsWith('Could not join the channel ('), 'failed: expected the generic failure reply, got ' + failed.replies.at(-1))
check(failed.replies.at(-1).includes('500'), 'failed: expected the server error in the reply')

if (!process.exitCode) console.log('jc tests passed')
