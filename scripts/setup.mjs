import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import bcrypt from 'bcryptjs'
if (existsSync('.env') || existsSync('.private/login.txt')) {
  console.log('Kept existing configuration. Local credentials, if generated here, are in .private/login.txt.')
} else {
  const password = randomBytes(18).toString('base64url')
  const db = randomBytes(24).toString('hex')
  mkdirSync('.private', { recursive: true, mode: 0o700 })
  const save = (path, value) => writeFileSync(path, value, { flag: 'wx', mode: 0o600 })
  save(
    '.env',
    `DB_PASSWORD=${db}
DATABASE_URL=postgres://stockline:${db}@127.0.0.1:55432/stockline
KAFKA_BROKERS=127.0.0.1:19092
APP_ORIGIN=http://localhost:3000
LOGIN_ID=reviewer
LOGIN_HASH=${Buffer.from(bcrypt.hashSync(password, 12)).toString('base64')}
`,
  )
  save('.private/login.txt', `User ID: reviewer\nPassword: ${password}\n`)
  console.log('Saved local credentials in .private/login.txt. Keep this file private.')
}
