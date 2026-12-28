import assert from 'node:assert/strict'
import lb from '../plugins/lb.js'

const replies = []
let bots = []
let listError = null
const ctx = {
  client: {
    bot: {
      listBots: async () => {
        if (listError) throw listError
        return bots
      }
    }
  },
  logger: { warn() {} },
  reply: async (text) => { replies.push(text) }
}

bots = [
  { jid: '867051314767696@bot', fbidJid: '867051314767696@bot', personaId: 'p1', isDefault: true, section: 'Meta AI' },
  { jid: '1807055946647696@bot', fbidJid: '1807055946647696@bot', personaId: 'p2', isDefault: false }
]
await lb.execute(ctx)
assert.deepEqual(replies, ['867051314767696@bot [Meta AI] (default)\n1807055946647696@bot'])

replies.length = 0
bots = []
await lb.execute(ctx)
assert.deepEqual(replies, ['No bots are available for this account.'])

replies.length = 0
bots = [{ jid: '999@bot', fbidJid: '999@bot', personaId: 'p3', isDefault: false, section: 'AI Studio' }]
await lb.execute(ctx)
assert.deepEqual(replies, ['999@bot [AI Studio]'])

replies.length = 0
listError = new Error('network down')
await lb.execute(ctx)
assert.deepEqual(replies, ['Could not load the bot list.'])

console.log('lb test passed')
