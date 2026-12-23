import { setTimeout as sleep } from 'node:timers/promises'
import { pool, transaction, report } from './db.ts'
import { makeProducer } from './kafka.ts'

const plan: [string, number, string?][] = [
  ['PRD001', 50, '100.00'],
  ['PRD002', 40, '75.50'],
  ['PRD001', 30, '120.00'],
  ['PRD003', 24, '250.00'],
  ['PRD001', 60],
  ['PRD001', 20, '135.00'],
  ['PRD002', 12],
  ['PRD003', 6, '300.00'],
  ['PRD001', 25],
]
export async function reserve(id: string, delay = 1000) {
  return transaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(88922)')
    const found = (await db.query('SELECT id FROM runs WHERE id=$1', [id])).rows[0]
    if (found) return found.id as string
    const clean = !(await db.query('SELECT 1 FROM runs UNION ALL SELECT 1 FROM products LIMIT 1')).rowCount
    const suffix = clean ? '' : '-' + id.slice(0, 8).toUpperCase()
    await db.query('INSERT INTO runs(id,suffix,delay_ms) VALUES ($1,$2,$3)', [id, suffix, delay])
    return id
  })
}

// Resume a partially acknowledged run using exactly the same headers and body.
export async function publishRun(id: string) {
  const db = await pool.connect()
  const onError = (e: Error) => report('publisher-db', e)
  db.on('error', onError)
  try {
    await db.query('SELECT pg_advisory_lock(hashtextextended($1,17))', [id])
    const run = (await db.query('SELECT * FROM runs WHERE id=$1', [id])).rows[0]
    if (!run || run.failed || run.published === plan.length) return
    const producer = makeProducer()
    try {
      for (let i = run.published; i < plan.length; i++) {
        const [code, quantity, unit_price] = plan[i]
        const product_id = code + run.suffix
        const timestamp = new Date(+run.started + i * Math.max(run.delay_ms, 1)).toISOString()
        const body = JSON.stringify({
          product_id,
          quantity,
          event_type: unit_price ? 'purchase' : 'sale',
          unit_price,
          timestamp,
        })
        const logical = `${id}:${i + 1}`
        await producer.publish(product_id, body, logical, id)
        // Render's broker is ephemeral. Keep the durable run cursor behind the
        // consumer commit so a replacement instance can resend the same ID.
        if (process.env.STOCKLINE_BROKER_ID) {
          const deadline = Date.now() + 30000
          while (!(await db.query('SELECT 1 FROM events WHERE logical_id=$1', [logical])).rowCount) {
            if (Date.now() >= deadline) throw Error('Consumer acknowledgement timed out')
            await sleep(100)
          }
        }
        await db.query('UPDATE runs SET published=$1 WHERE id=$2', [i + 1, id])
        if (i < plan.length - 1) await sleep(run.delay_ms)
      }
    } catch (e) {
      await db.query('UPDATE runs SET failed=9-published WHERE id=$1', [id])
      throw e
    } finally {
      await producer.close()
    }
  } finally {
    db.off('error', onError)
    // Destroy the dedicated session to release its advisory lock even after a failed query.
    db.release(true)
  }
}
export function scheduler() {
  let pending: Promise<void> | undefined
  const tick = () => {
    if (pending) return
    pending = pool
      .query('SELECT id FROM runs WHERE published+failed<9 ORDER BY number LIMIT 1')
      .then(async (r) => {
        if (r.rowCount) await publishRun(r.rows[0].id)
      })
      .catch((e) => report('publish', e))
      .finally(() => {
        pending = undefined
      })
  }
  const timer = setInterval(tick, 500)
  return {
    tick,
    async stop() {
      clearInterval(timer)
      await pending
    },
  }
}
