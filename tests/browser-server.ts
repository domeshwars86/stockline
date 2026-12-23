import { isolate } from './helpers.ts'
import bcrypt from 'bcryptjs'
await isolate()
Object.assign(process.env, {
  PORT: '37123',
  APP_ORIGIN: 'http://127.0.0.1:37123',
  NODE_ENV: 'production',
  LOGIN_ID: 'tester',
  LOGIN_HASH: Buffer.from(bcrypt.hashSync(process.env.TEST_PASSWORD!, 10)).toString('base64'),
})
const dist = '../server/dist/'
await (await import(dist + 'db.js')).migrate()
await (await import(dist + 'kafka.js')).bootstrap()
await import(dist + 'main.js')
