import 'dotenv/config'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
const vars = ['LOGIN_HASH', 'DB_PASSWORD', 'KAFKA_PASSWORD', 'DATABASE_URL']
const secrets = vars.map((key) => process.env[key]).filter(Boolean)
if (existsSync('.private/login.txt'))
  secrets.push(readFileSync('.private/login.txt', 'utf8').split('Password: ')[1].trim())
const files = readdirSync('web/dist', { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
assert.ok(files.length > 1 && secrets.length)
for (const f of files) {
  const content = readFileSync(f.parentPath + '/' + f.name)
  for (const token of [...vars, ...secrets, 'postgres://', 'brief/acceptance'])
    assert.ok(!content.includes(token), 'Private data in ' + f.name)
}
console.log(files.length + ' built files checked for private credentials and server variables.')
