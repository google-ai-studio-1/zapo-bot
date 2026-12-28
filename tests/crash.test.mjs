import { spawn } from 'node:child_process'
import { execSync } from 'node:child_process'
import { openBotDatabase } from '../src/database.js'

execSync('rm -f /tmp/zapo-bot-test/crash.sqlite /tmp/zapo-bot-test/crash.sqlite-wal /tmp/zapo-bot-test/crash.sqlite-shm')
const child = spawn(process.execPath, ['tests/crash-writer.mjs'], {
  cwd: '/home/hatch/workspace/zapo-bot',
  stdio: 'ignore'
})
await new Promise((resolve) => setTimeout(resolve, 1500))
child.kill('SIGKILL')
await new Promise((resolve) => child.on('exit', resolve))
console.log('writer killed with SIGKILL')

const db = openBotDatabase('/tmp/zapo-bot-test/crash.sqlite')
const rows = (await db.listAllows()).filter((row) => row.kind === 'user')
const numbers = rows.map((row) => Number(row.jid.replace('user', '').replace('@s.whatsapp.net', '')))
const max = Math.max(...numbers)
const contiguous = numbers.length === max && numbers.every((n) => n >= 1 && n <= max)
console.log(`rows: ${numbers.length}, max user number: ${max}, contiguous 1..max: ${contiguous}`)
console.log('self_mode value:', await db.getSelfMode())
console.log('integrity check passed on reopen (openBotDatabase runs it)')
await db.close()
if (!contiguous) {
  console.log('ERROR: partial rows detected')
  process.exitCode = 1
}
console.log('crash test done')
