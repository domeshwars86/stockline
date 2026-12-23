import { isolate, waitFor } from './helpers.ts'
import assert from 'node:assert/strict'
await isolate()
const { pool, migrate } = await import('../server/src/db.ts')
const { bootstrap, makeProducer, startConsumer } = await import('../server/src/kafka.ts')
await migrate()
await bootstrap()
const worker = startConsumer(),
  producer = makeProducer()
try {
  await waitFor(worker.ready)
  for (const [quantity, unit_price] of [
    [50, 100],
    [30, 120],
    [60, 0],
  ]) {
    await producer.publish(
      'PRD001',
      JSON.stringify({
        product_id: 'PRD001',
        event_type: unit_price ? 'purchase' : 'sale',
        quantity,
        unit_price,
        timestamp: '2025-07-12T10:00:00Z',
      }),
    )
  }
  await waitFor(async () => (await pool.query('SELECT * FROM sales')).rowCount === 1)
  const result = (
    await pool.query(
      'SELECT batch_id, a.quantity, a.cost, b.remaining FROM sale_allocations a JOIN inventory_batches b ON a.batch_id=b.id ORDER BY batch_id',
    )
  ).rows
  console.table(result)
  assert.deepEqual(
    result.map((r) => [r.quantity, r.cost, r.remaining]),
    [
      [50, '500000', 0],
      [10, '120000', 20],
    ],
  )
} finally {
  await worker.stop()
  await producer.close()
  await pool.end()
}
