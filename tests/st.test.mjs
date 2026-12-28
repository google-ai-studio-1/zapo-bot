import assert from 'node:assert/strict'
import { createShare, deleteShare, discoverShareText } from '../src/sharetext.js'

const bundle = [
  '"https://api.example.test","NEXT_PUBLIC_CONVEX_URL"',
  'a.f.shares.createShare a.f.shares.deleteShare a.f.shares.updateShareTitle',
  'id:"expiry-select",children:[{value:"24h",children:"24 hours"},{value:"1w",children:"1 week"},' +
    '{value:"1M",className:"x",children:(0,c.jsxs)("span",{children:["1 month"]})},' +
    '{value:"never",className:"x",children:(0,c.jsxs)("span",{children:["Never"]})}]',
  '{value:"auto",label:"Auto-detect"}{value:"python",label:"Python"}'
].join('\n')

function stubFetch(calls) {
  return async (url, init) => {
    calls.push({ url, init })
    if (url.endsWith('/')) return { ok: true, text: async () => '<script src="/_next/static/chunks/a.js"></script>' }
    if (url.endsWith('a.js')) return { ok: true, text: async () => bundle }
    const body = JSON.parse(init.body)
    if (body.path === 'shares:createShare' && body.args.password) {
      return { ok: true, json: async () => ({ status: 'error', errorData: { action: 'upgrade', message: 'Password protection is a Pro feature.' } }) }
    }
    if (body.path === 'shares:createShare') {
      return { ok: true, json: async () => ({ status: 'success', value: { slug: 'abc12345', expiresAt: 1797433113880 } }) }
    }
    return { ok: true, json: async () => ({ status: 'success', value: { success: true } }) }
  }
}

const calls = []
const config = await discoverShareText(stubFetch(calls))
assert.equal(config.apiOrigin, 'https://api.example.test')
assert.equal(config.createPath, 'shares:createShare')
assert.deepEqual(config.expiry.map((o) => o.value), ['24h', '1w', '1M', 'never'])
assert.deepEqual(config.expiry.map((o) => o.label), ['24 hours', '1 week', '1 month', 'Never'])
assert.deepEqual(config.languages.map((l) => l.value), ['auto', 'python'])

const share = await createShare(config, { text: ' halo ', expiry: '24h', language: 'python' }, stubFetch(calls))
assert.equal(share.url, 'https://sharetext.io/abc12345')
assert.equal(share.deleteKey.length, 32)
const createCall = calls.at(-1)
const createArgs = JSON.parse(createCall.init.body).args
assert.equal(createArgs.text, 'halo')
assert.equal(JSON.parse(createArgs.shareOptions).language, 'python')

await assert.rejects(
  createShare(config, { text: 'x', expiry: '24h', password: 'secret' }, stubFetch(calls)),
  /Pro feature/
)
const deleted = await deleteShare(config, 'abc12345', share.deleteKey, stubFetch(calls))
assert.equal(deleted.success, true)
console.log('st tests passed')
