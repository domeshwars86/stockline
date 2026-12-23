import { pool, transaction } from './db.ts'
import { money, average } from './finance.ts'

const progress = `SELECT r.id,r.number,r.suffix,r.published,r.failed,
  count(*) FILTER (WHERE e.outcome='applied')::int applied,
  count(*) FILTER (WHERE e.outcome='rejected')::int rejected
  FROM runs r LEFT JOIN events e ON e.run_id=r.id`
export async function status(id: string) {
  return (await pool.query(progress + ' WHERE r.id=$1 GROUP BY r.id', [id])).rows[0]
}
export async function overview(run: string | null) {
  return transaction(async (db) => {
    const batches = await db.query(
      `SELECT b.product_id, sum(remaining) units,
        sum(remaining*unit_cost) value,sum(b.original*unit_cost) purchased
      FROM inventory_batches b JOIN events e ON e.id=b.id
      WHERE ($1::uuid IS NULL OR e.run_id=$1)
      GROUP BY b.product_id ORDER BY b.product_id`,
      [run],
    )
    let units = 0n,
      value = 0n,
      purchases = 0n
    const stock = batches.rows.map((b) => {
      units += BigInt(b.units)
      value += BigInt(b.value)
      purchases += BigInt(b.purchased)
      return {
        product: b.product_id,
        quantity: b.units,
        inventory_cost: money(b.value),
        average_unit_cost: average(BigInt(b.value), BigInt(b.units)),
      }
    })
    const summary = (
      await db.query(
        `SELECT coalesce(sum(s.cost),0) sold, max(e.ingested) AS updated,
      (array_agg(s.id ORDER BY e.occurred DESC,e.id DESC) FILTER (WHERE s.id IS NOT NULL))[1] latest,
      count(*)::int records FROM events e LEFT JOIN sales s ON e.id=s.id
      WHERE e.outcome<>'replay' AND ($1::uuid IS NULL OR e.run_id=$1)`,
        [run],
      )
    ).rows[0]
    const runs = (await db.query(progress + ' GROUP BY r.id ORDER BY r.number DESC')).rows
    return {
      stock,
      runs,
      updated: summary.updated,
      latest: summary.latest,
      records: summary.records,
      totals: {
        quantity: units.toString(),
        inventory_cost: money(value),
        purchases: money(purchases),
        fifo_cost_sold: money(summary.sold),
      },
    }
  }, true)
}
export type Filters = {
  run: string | null
  product: string
  search: string
  kind: string
  limit: number
  cursor: string | null
}
export async function ledger({ run, product, search, kind, limit, cursor }: Filters) {
  const result = await pool.query(
    `SELECT e.id,e.product_id product,e.kind,e.quantity,e.outcome,e.reason,
      coalesce(e.occurred,e.ingested) AS at,b.unit_cost,coalesce(s.cost,b.original*b.unit_cost) cost
    FROM events e LEFT JOIN sales s ON s.id=e.id LEFT JOIN inventory_batches b ON b.id=e.id
    WHERE e.outcome<>'replay' AND ($1::uuid IS NULL OR e.run_id=$1)
      AND ($2='' OR e.product_id=$2)
      AND ($3='' OR strpos(lower(e.product_id),lower($3))>0 OR e.id::text=ltrim($3,'#0'))
      AND ($4='' OR e.kind=$4 OR e.outcome=$4)
      AND ($5::bigint IS NULL OR (coalesce(e.occurred,e.ingested),e.id) <
        (SELECT coalesce(occurred,ingested),id FROM events WHERE id=$5))
    ORDER BY at DESC,e.id DESC LIMIT $6`,
    [run, product, search, kind, cursor, limit + 1],
  )
  const rows = result.rows
    .slice(0, limit)
    .map((r) => ({
      ...r,
      unit_cost: r.unit_cost ? money(r.unit_cost) : null,
      cost: r.cost ? money(r.cost) : null,
    }))
  return { rows, next: result.rows.length > limit ? rows.at(-1).id : null }
}

export async function sale(id: string) {
  const { rows } = await pool.query(
    `SELECT s.id,s.product_id product,s.quantity,s.cost,e.occurred,
    a.batch_id,a.quantity units,a.unit_cost,a.cost subtotal,b.purchased
    FROM sales s JOIN events e ON e.id=s.id JOIN sale_allocations a ON s.id=a.sale_id
    JOIN inventory_batches b ON b.id=a.batch_id WHERE s.id=$1 ORDER BY b.purchased,b.id`,
    [id],
  )
  const s = rows[0]
  if (!s) return
  const traced =
    rows.reduce((n, r) => n + r.units, 0) === s.quantity &&
    rows.reduce((n, r) => n + BigInt(r.subtotal), 0n) === BigInt(s.cost)
  return {
    id,
    product: s.product,
    quantity: s.quantity,
    cost: money(s.cost),
    at: s.occurred,
    traced,
    allocations: rows.map((r) => ({
      batch: r.batch_id,
      at: r.purchased,
      units: r.units,
      unit_cost: money(r.unit_cost),
      subtotal: money(r.subtotal),
    })),
  }
}
