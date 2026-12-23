import express, { type Request, type Response, type NextFunction } from 'express'
import helmet from 'helmet'
import type { PoolClient } from 'pg'
import { fileURLToPath } from 'node:url'
import { installAuth, throttled, valid, fail } from './auth.ts'
import { pool, report } from './db.ts'
import { uuid } from './ingest.ts'
import { overview, ledger, sale, status } from './queries.ts'
import { reserve, scheduler } from './simulator.ts'

const numberId = /^[1-9]\d{0,17}$/
export function createApp(healthy: () => boolean) {
  const app = express()
  const jobs = scheduler()
  app.disable('x-powered-by')
  if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1)
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: { 'upgrade-insecure-requests': null, 'script-src': ["'self'"], 'font-src': ["'self'"] },
      },
    }),
  )
  app.use(
    '/api',
    (_req, res, next) => {
      res.set('Cache-Control', 'no-store')
      next()
    },
    express.json({ limit: '4kb' }),
  )
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true })
  })
  app.get('/api/ready', async (_req, res) => {
    const ok =
      healthy() &&
      (await pool.query('SELECT 1 FROM events LIMIT 1').then(
        () => true,
        () => false,
      ))
    res.status(ok ? 200 : 503).json({ ready: ok })
  })
  installAuth(app)
  app.get('/api', (_req, res) => {
    res.json({ overview: '/api/overview', ledger: '/api/ledger', stream: '/api/stream', ready: '/api/ready' })
  })
  app.use(['/api/overview', '/api/ledger'], (req, res, next) => {
    if (req.query.run !== undefined && (typeof req.query.run !== 'string' || !uuid.test(req.query.run)))
      return fail(res, 400, 'Invalid run.')
    res.locals.run = req.query.run || null
    next()
  })
  app.get('/api/overview', async (_req, res) => {
    res.json(await overview(res.locals.run))
  })
  app.get('/api/ledger', async (req, res) => {
    const { product = '', search = '', kind = '', limit = '10', cursor = null } = req.query
    if (
      typeof product !== 'string' ||
      product.length > 64 ||
      typeof search !== 'string' ||
      search.length > 64 ||
      typeof kind !== 'string' ||
      !['', 'purchase', 'sale', 'rejected'].includes(kind) ||
      typeof limit !== 'string' ||
      !/^(?:[1-9]|[1-4]\d|50)$/.test(limit) ||
      (cursor !== null && (typeof cursor !== 'string' || !numberId.test(cursor)))
    )
      return fail(res, 400, 'Invalid ledger filter or cursor.')
    res.json(await ledger({ run: res.locals.run, product, search, kind, limit: Number(limit), cursor }))
  })
  app.get('/api/sales/:id', async (req, res) => {
    if (!numberId.test(req.params.id)) return fail(res, 400, 'Invalid sale ID.')
    const result = await sale(req.params.id)
    if (!result) return fail(res, 404, 'Sale not found.')
    res.json(result)
  })
  app.post('/api/simulations', throttled(6), async (req, res) => {
    const id = req.get('Idempotency-Key')
    if (!id || !uuid.test(id)) return fail(res, 400, 'Supply a UUID Idempotency-Key.')
    if (!healthy()) return fail(res, 503, 'Kafka unavailable. Try again when live.')
    await reserve(id)
    jobs.tick()
    res.status(202).json({ id })
  })
  app.get('/api/simulations/:id', async (req, res) => {
    if (!uuid.test(req.params.id)) return fail(res, 400, 'Invalid simulation ID.')
    const result = await status(req.params.id)
    if (!result) return fail(res, 404, 'Simulation not found.')
    res.json(result)
  })

  // One committed revision probe for all listeners. A reconnect always gets a fresh snapshot.
  const clients = new Set<Response>()
  let checking = false
  async function currentRevision() {
    const { rows } = await pool.query(`SELECT (SELECT count(*) FROM events) events,
        count(*) runs, sum(published) published, sum(failed) failed FROM runs`)
    return { revision: JSON.stringify(rows[0]), live: healthy() }
  }
  app.get('/api/revision', async (_req, res) => {
    res.json(await currentRevision())
  })
  async function notify() {
    if (checking || !clients.size) return
    checking = true
    try {
      const { revision, live } = await currentRevision()
      for (const res of clients) {
        if (res.locals.token && !(await valid(res.locals.token))) {
          res.end('event: expired\ndata: {}\n\n')
          clients.delete(res)
        } else if (
          revision !== res.locals.last ||
          live !== res.locals.live ||
          Date.now() - res.locals.sent > 4000
        ) {
          if (!res.write('data: ' + JSON.stringify({ live, revision }) + '\n\n')) res.end()
          Object.assign(res.locals, { last: revision, live, sent: Date.now() })
        }
      }
    } catch (e) {
      report('stream', e)
      for (const res of clients) res.end()
    } finally {
      checking = false
    }
  }
  // PostgreSQL sends notifications only after commit. Retain bounded polling
  // to cover listener reconnects, the initial subscription and run metadata.
  let listener: PoolClient | undefined
  let stopped = false,
    connecting = false
  async function listen() {
    if (stopped || connecting || listener) return
    connecting = true
    try {
      const client = await pool.connect()
      if (stopped) {
        client.release()
        return
      }
      listener = client
      const lost = () => {
        if (listener === client) {
          listener = undefined
          client.release(true)
        }
      }
      client.on('error', lost)
      client.on('notification', () => void notify())
      try {
        await client.query('LISTEN stock_changed')
      } catch (e) {
        lost()
        throw e
      }
    } catch (e) {
      report('listen', e)
    } finally {
      connecting = false
    }
  }
  void listen()
  const timer = setInterval(() => {
    void listen()
    void notify()
  }, 1500)
  app.get('/api/stream', (_req, res) => {
    res.set({
      'Content-Type': 'text/event-stream',
      'X-Accel-Buffering': 'no',
      'Cache-Control': 'no-cache, no-transform',
    })
    res.flushHeaders()
    res.write('retry: 2000\n\n')
    clients.add(res)
    res.on('close', () => clients.delete(res))
    void notify()
  })
  app.use('/api', (_req, res) => fail(res, 404, 'Route not found.'))
  const root = fileURLToPath(new URL('../../web/dist/', import.meta.url))
  app.use(express.static(root))
  app.get('/ledger', (_req, res) => res.sendFile('index.html', { root }))
  app.use((e: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) {
      res.end()
      return
    }
    const status = (e as { status?: number }).status
    if (status === 400 || status === 413) return fail(res, status, 'Invalid request body.')
    report('request', e)
    fail(res, 503, 'Service temporarily unavailable. Please retry.')
  })
  return {
    app,
    async stop() {
      stopped = true
      const current = listener
      listener = undefined
      current?.release(true)
      clearInterval(timer)
      for (const res of clients) res.end()
      await jobs.stop()
    },
  }
}
