import { createHash, randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import type { Express, Request, Response, NextFunction } from 'express'
import { rateLimit } from 'express-rate-limit'
import { pool, required } from './db.ts'
const origin = required('APP_ORIGIN')
const secure = origin.startsWith('https://')
const user = required('LOGIN_ID')
const hash = Buffer.from(required('LOGIN_HASH'), 'base64').toString()
if (!/^\$2[aby]\$\d\d\$.{53}$/.test(hash)) throw Error('Invalid login hash')
if (
  process.env.NODE_ENV === 'production' &&
  !secure &&
  !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
)
  throw Error('HTTPS required')
const duration = 30 * 60 * 1000
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const options = { httpOnly: true, sameSite: 'strict' as const, secure, path: '/api' }
export function fail(res: Response, status: number, message: string) {
  res.status(status).json({ error: { status, message } })
}
export const throttled = (limit: number) =>
  rateLimit({
    windowMs: 60000,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => fail(res, 429, 'Too many attempts. Try again in a minute.'),
  })
async function verify(id: unknown, password: unknown) {
  if (typeof password !== 'string' || !password || Buffer.byteLength(password) > 72) return false
  return (await bcrypt.compare(password, hash)) && id === user
}
export async function valid(token: string) {
  return !!(await pool.query('SELECT 1 FROM sessions WHERE digest=$1 AND expires>now()', [token])).rowCount
}
export function installAuth(app: Express) {
  const limit = throttled(12)
  app.use('/api', (req, res, next) => {
    const from = req.get('origin')
    if (
      (from && from !== origin) ||
      req.get('sec-fetch-site') === 'cross-site' ||
      (req.method === 'POST' &&
        !req.get('authorization') &&
        (from !== origin || req.get('x-stockline') !== '1'))
    )
      return fail(res, 403, 'Same-origin request required.')
    next()
  })
  app.post('/api/login', limit, async (req, res) => {
    if (!(await verify(req.body?.id, req.body?.password)))
      return fail(res, 401, 'Incorrect user ID or password.')
    const key = randomBytes(32).toString('hex')
    await pool.query('DELETE FROM sessions WHERE expires<=now()')
    await pool.query('INSERT INTO sessions VALUES ($1,$2)', [digest(key), new Date(Date.now() + duration)])
    res.cookie('stockline', key, { ...options, maxAge: duration }).json({ user })
  })
  app.use('/api', (req, res, next) => (req.get('authorization') ? limit(req, res, next) : next()))
  app.use('/api', async (req: Request, res: Response, next: NextFunction) => {
    const auth = req.get('authorization')
    if (auth) {
      if (/^Basic /i.test(auth)) {
        const raw = Buffer.from(auth.slice(6), 'base64').toString()
        const i = raw.indexOf(':')
        if (i > 0 && (await verify(raw.slice(0, i), raw.slice(i + 1)))) return next()
      }
    } else {
      const key = req.get('cookie')?.match(/(?:^|;\s*)stockline=([a-f0-9]{64})(?:;|$)/)?.[1]
      if (key && (await valid(digest(key)))) {
        res.locals.token = digest(key)
        return next()
      }
    }
    if (req.path === '/session' && req.method === 'GET' && !auth) {
      res.json({ user: null })
      return
    }
    fail(res, 401, 'Sign in to continue.')
  })
  app.get('/api/session', (_req, res) => {
    res.json({ user })
  })
  app.post('/api/logout', async (_req, res) => {
    if (res.locals.token) await pool.query('DELETE FROM sessions WHERE digest=$1', [res.locals.token])
    res.clearCookie('stockline', options).sendStatus(204)
  })
}
