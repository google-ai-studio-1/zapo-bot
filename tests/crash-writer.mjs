import { openBotDatabase } from '../src/database.js'

const db = openBotDatabase('/tmp/zapo-bot-test/crash.sqlite')
let i = 0
setInterval(() => {
  i += 1
  db.setSelfMode(i % 2 === 0 ? 'on' : 'off').catch(() => {})
  db.addAllow('user', `user${i}@s.whatsapp.net`).catch(() => {})
  if (i % 500 === 0) process.stdout.write(`wrote ${i}\n`)
}, 1)
