import { createHash } from 'node:crypto'
import { transaction } from './db.ts'
import { allocate, decode, Rejection, type Movement, type Batch } from './finance.ts'

export interface Delivery {
  topic: string
  partition: number
  offset: bigint
  body: string
  id?: string
  run?: string
}
export const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i

export function apply(d: Delivery) {
  return transaction(async (db) => {
    const coord = [d.topic, d.partition, d.offset.toString(), process.env.STOCKLINE_BROKER_ID || '']
    const hash = createHash('sha256').update(d.body).digest('hex')
    const lock = async (key: string) =>
      db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key])
    await lock('coord:' + coord.join(':'))
    const seen = await db.query(
      'SELECT id FROM events WHERE topic=$1 AND partition_id=$2 AND broker_offset=$3 AND broker_id=$4',
      coord,
    )
    if (seen.rowCount) return { id: seen.rows[0].id as string, outcome: 'replay' }

    const logical = d.id !== undefined && /^[a-zA-Z0-9._:-]{1,128}$/.test(d.id) ? d.id : null
    let event: Movement | undefined, allocation: ReturnType<typeof allocate> | undefined
    let reason: string | null = null,
      original: string | null = null,
      run: string | null = null
    let outcome = 'applied'
    if (logical) {
      await lock('logical:' + logical)
      const prior = (await db.query('SELECT id,fingerprint FROM events WHERE logical_id=$1', [logical]))
        .rows[0]
      if (prior) {
        original = prior.id
        if (prior.fingerprint === hash) outcome = 'replay'
        else {
          outcome = 'rejected'
          reason = 'Conflicting event ID previously used by #' + original
        }
      }
    }
    if (!original) {
      try {
        if (d.id !== undefined && !logical) throw new Rejection('Invalid event ID header')
        if (
          d.run &&
          uuid.test(d.run) &&
          logical?.startsWith(d.run + ':') &&
          (await db.query('SELECT id FROM runs WHERE id=$1', [d.run])).rowCount
        )
          run = d.run
        event = decode(d.body)
        // Also serialize the first purchase, before a product row exists.
        await lock('product:' + event.product)
        const product = (
          await db.query('SELECT last_applied FROM products WHERE id=$1 FOR UPDATE', [event.product])
        ).rows[0]
        if (product && event.at < product.last_applied)
          throw new Rejection('Late event precedes last applied time')
        if (event.kind === 'sale') {
          const open = await db.query<Batch>(
            `SELECT id,remaining,unit_cost FROM inventory_batches
            WHERE product_id=$1 AND remaining>0 ORDER BY purchased,id FOR UPDATE`,
            [event.product],
          )
          allocation = allocate(event.units, open.rows)
        }
      } catch (e) {
        if (!(e instanceof Rejection)) throw e
        outcome = 'rejected'
        reason = e.message
      }
    }
    const id: string = (
      await db.query(
        `INSERT INTO events
      (topic,partition_id,broker_offset,broker_id,logical_id,fingerprint,run_id,product_id,kind,quantity,occurred,outcome,reason,original)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
        [
          ...coord,
          original ? null : logical,
          hash,
          run,
          event?.product,
          event?.kind,
          event?.units,
          event?.at,
          outcome,
          reason,
          original,
        ],
      )
    ).rows[0].id
    if (event && outcome === 'applied') {
      const { product, at, units, price } = event
      await db.query(
        `INSERT INTO products(id,last_applied) VALUES ($1,$2)
        ON CONFLICT(id) DO UPDATE SET last_applied=EXCLUDED.last_applied`,
        [product, at],
      )
      if (price !== null) {
        await db.query('INSERT INTO inventory_batches VALUES ($1,$2,$3,$3,$4,$5)', [
          id,
          product,
          units,
          price,
          at,
        ])
      } else if (allocation) {
        await db.query('INSERT INTO sales VALUES ($1,$2,$3,$4)', [id, product, units, allocation.cost])
        for (const part of allocation.parts) {
          await db.query('UPDATE inventory_batches SET remaining=remaining-$1 WHERE id=$2', [
            part.units,
            part.batch,
          ])
          await db.query(
            'INSERT INTO sale_allocations(sale_id,batch_id,quantity,unit_cost) VALUES ($1,$2,$3,$4)',
            [id, part.batch, part.units, part.price],
          )
        }
      }
    }
    await db.query("SELECT pg_notify('stock_changed',$1)", [id])
    return { id, outcome }
  })
}
