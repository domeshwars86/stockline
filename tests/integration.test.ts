import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { isolate, waitFor } from './helpers.ts'
import type { Delivery } from '../server/src/ingest.ts'
await isolate()
const password = randomUUID()
process.env.LOGIN_ID = 'review'
process.env.LOGIN_HASH = Buffer.from(bcrypt.hashSync(password, 10)).toString('base64')
const { pool, migrate } = await import('../server/src/db.ts')
const { bootstrap, makeProducer, startConsumer } = await import('../server/src/kafka.ts')
const { apply } = await import('../server/src/ingest.ts')
const { createApp } = await import('../server/src/api.ts')
const { overview, sale } = await import('../server/src/queries.ts')
await migrate()
await migrate()
await bootstrap()
const producer = makeProducer()
let crash = false,
  recovered = false,
  rollback = false,
  rolledBack = false
async function instrument(delivery: Delivery) {
  if (delivery.id === 'rollback' && !rollback) {
    rollback = true
    try {
      await apply(delivery)
    } catch (e) {
      const { rows } = await pool.query("SELECT remaining FROM inventory_batches WHERE product_id='ROLL'")
      assert.equal(rows[0].remaining, 10)
      assert.equal((await pool.query("SELECT id FROM events WHERE logical_id='rollback'")).rowCount, 0)
      await pool.query('DROP TRIGGER fail_once ON sale_allocations')
      rolledBack = true
      throw e
    }
  }
  const result = await apply(delivery)
  if (delivery.id === 'crash') {
    if (!crash) {
      crash = true
      throw Error('Simulated process loss between commits')
    }
    recovered = result.outcome === 'replay'
  }
  return result
}
let worker = startConsumer(undefined, instrument)
const api = createApp(() => worker.ready())
const server = api.app.listen(0, '127.0.0.1')
await waitFor(() => server.listening && worker.ready())
const address = server.address()
if (!address || typeof address === 'string') throw Error('No server')
const base = 'http://127.0.0.1:' + address.port + '/api/'
after(async () => {
  await api.stop()
  server.close()
  await worker.stop()
  await producer.close()
  await pool.end()
})
const basic = { authorization: 'Basic ' + Buffer.from('review:' + password).toString('base64') }
const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL('fixtures/' + name + '.json', import.meta.url), 'utf8'))
const scenario = fixture('scenario')
const request = (path: string, headers: Record<string, string> = basic, method = 'GET') =>
  fetch(base + path, { headers, method, signal: AbortSignal.timeout(10000) })
const count = async (table: string) =>
  Number((await pool.query('SELECT count(*) FROM ' + table)).rows[0].count)
const stock = async (product: string) => (await overview(null)).stock.find((p) => p.product === product)!
function event(product: string, quantity = 10, type = 'purchase', time = '2025-07-12T10:00:00Z') {
  return JSON.stringify({ product_id: product, quantity, event_type: type, unit_price: 100, timestamp: time })
}
async function publish(product: string, body: string, id?: string) {
  const { partition, offset } = await producer.publish(product, body, id)
  const read = async () =>
    (
      await pool.query('SELECT * FROM events WHERE partition_id=$1 AND broker_offset=$2', [
        partition,
        offset.toString(),
      ])
    ).rows[0]
  await waitFor(read, 30000)
  return read()
}
async function reconcile() {
  const mismatch = await pool.query(`WITH b AS (SELECT product_id,sum(original) bought,sum(remaining) remain,
    sum(original*unit_cost) spent,sum(remaining*unit_cost) balance FROM inventory_batches GROUP BY product_id),
    s AS (SELECT product_id,sum(quantity) sold,sum(cost) cost FROM sales GROUP BY product_id)
    SELECT * FROM b FULL JOIN s USING (product_id)
    WHERE bought IS NULL OR bought<>remain+coalesce(sold,0) OR spent<>balance+coalesce(cost,0)`)
  assert.deepEqual(mismatch.rows, [])
  const sales = await pool.query(`SELECT s.id FROM sales s LEFT JOIN sale_allocations a ON a.sale_id=s.id
    GROUP BY s.id HAVING sum(a.quantity) IS DISTINCT FROM s.quantity::bigint OR sum(a.cost) IS DISTINCT FROM s.cost::numeric`)
  assert.deepEqual(sales.rows, [])
}

test('public health, protected reads, denied mutations and Basic authentication', async () => {
  for (const path of ['health', 'ready']) assert.equal((await request(path, {})).status, 200)
  for (const path of ['', 'overview', 'ledger', 'sales/1', 'stream', 'simulations/' + randomUUID()])
    assert.equal((await request(path, {})).status, 401)
  assert.equal((await request('')).status, 200)
  assert.equal((await request('simulations', {}, 'POST')).status, 403)
  assert.equal((await request('overview', { authorization: 'Basic eDp5' })).status, 401)
  assert.equal((await request('overview')).status, 200)
  const login = await fetch(base + 'login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-stockline': '1', origin: process.env.APP_ORIGIN! },
    body: JSON.stringify({ id: 'review', password }),
  })
  assert.equal(login.status, 200)
  const set = login.headers.get('set-cookie')!
  assert.match(set, /HttpOnly/)
  assert.match(set, /SameSite=Strict/)
  Object.assign(headers, { cookie: set.split(';')[0] })
  assert.equal((await request('simulations', headers, 'POST')).status, 403)
  assert.equal((await request('ledger?limit=51', headers)).status, 400)
  assert.equal((await request('sales/999', headers)).status, 404)
})
const headers: Record<string, string> = {}
for (let index = 0; index < 9; index++) {
  test(
    'acceptance step ' + (index + 1) + ' · committed API, allocation and conservation checks',
    async () => {
      const { event: row, expected } = scenario[index]
      const record = await publish(row.product_id, JSON.stringify(row))
      assert.equal(record.outcome, 'applied')
      const data = await (await request('overview', headers)).json()
      assert.deepEqual({ ...data.totals, quantity: Number(data.totals.quantity) }, expected.totals)
      assert.deepEqual(
        Object.fromEntries(
          data.stock.map((s: { product: string; quantity: string }) => {
            const { product, ...rest } = s
            return [product, { ...rest, quantity: Number(s.quantity) }]
          }),
        ),
        expected.stock,
      )
      const ledger = await (await request('ledger', headers)).json()
      assert.equal(ledger.rows[0].cost, expected.sale_fifo_cost || expected.purchase_cost)
      if (expected.allocations) {
        const detail = await sale(record.id)
        assert.equal(detail?.cost, expected.sale_fifo_cost)
        assert.equal(detail?.traced, true)
        assert.deepEqual(
          detail?.allocations.map((a) => ({
            purchase_event: Number(a.batch),
            quantity: a.units,
            unit_price: a.unit_cost,
            cost: a.subtotal,
          })),
          expected.allocations,
        )
      }
      await reconcile()
      console.log({ step: index + 1, ...data.totals })
      if (index === 8)
        assert.deepEqual(
          await Promise.all(['events', 'inventory_batches', 'sales', 'sale_allocations'].map(count)),
          [9, 6, 3, 5],
        )
    },
  )
}
test('original untagged shape, equal timestamps, logical replay, conflict and late input', async () => {
  const body = event('RAW', 50)
  await publish('RAW', body)
  const raw = JSON.stringify({
    product_id: 'RAW',
    event_type: 'sale',
    quantity: 12,
    timestamp: '2025-07-12T10:01:00Z',
  })
  assert.equal((await publish('RAW', raw)).outcome, 'applied')
  assert.equal((await stock('RAW')).quantity, '38')
  const same = event('SAME')
  const first = await publish('SAME', same, 'same1')
  await publish('SAME', same, 'same2')
  const split = await publish('SAME', event('SAME', 13, 'sale', '2025-07-12T11:00:00Z'))
  assert.equal((await sale(split.id))?.allocations[0].batch, first.id)
  assert.equal((await publish('SAME', same, 'same1')).outcome, 'replay')
  assert.match((await publish('SAME', event('SAME', 12), 'same1')).reason, /Conflicting/)
  assert.match((await publish('SAME', same)).reason, /Late/)
  assert.equal((await stock('SAME')).quantity, '7')
  await reconcile()
})
test('malformed, invalid and oversell records are terminal and the next valid event applies', async () => {
  for (const body of ['{', event('GOOD', -1), event('GOOD', 1, 'sale')])
    assert.equal((await publish('GOOD', body)).outcome, 'rejected')
  assert.equal(await stock('GOOD'), undefined)
  await publish('GOOD', event('GOOD'))
  await publish('GOOD', event('GOOD', 10, 'sale'))
  assert.deepEqual(await stock('GOOD'), {
    product: 'GOOD',
    quantity: '0',
    inventory_cost: '0.00',
    average_unit_cost: null,
  })
  await reconcile()
})
test('two simultaneous sales of 7 against 10', async () => {
  await publish('RACE', event('RACE'))
  const both = await Promise.all(
    ['race-a', 'race-b'].map((id) => publish('RACE', event('RACE', 7, 'sale'), id)),
  )
  assert.deepEqual(both.map((r) => r.outcome).sort(), ['applied', 'rejected'])
  assert.equal((await stock('RACE')).quantity, '3')
  await reconcile()
})
test('rollback on allocation failure and ordered recovery from uncommitted offset', async () => {
  await publish('ROLL', event('ROLL'))
  await pool.query(`CREATE FUNCTION injected() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'injected'; END $$;
    CREATE TRIGGER fail_once BEFORE INSERT ON sale_allocations FOR EACH ROW EXECUTE FUNCTION injected()`)
  await publish('ROLL', event('ROLL', 3, 'sale'), 'rollback')
  assert.ok(rolledBack)
  assert.equal((await stock('ROLL')).quantity, '7')
  await reconcile()
})
test('after database commit before offset commit, rejoin and replay exactly once financially', async () => {
  await publish('CRASH', event('CRASH'), 'crash')
  await waitFor(() => recovered, 30000)
  assert.equal((await stock('CRASH')).quantity, '10')
  await reconcile()
})
test('consumer shutdown, degraded readiness and restart with backlog', async () => {
  await worker.stop()
  assert.equal((await request('ready', {})).status, 503)
  await producer.publish('BACK', event('BACK'))
  worker = startConsumer()
  await waitFor(async () => !!(await stock('BACK')))
  assert.equal((await request('ready', {})).status, 200)
  await reconcile()
})
test('idempotent simulation start, scoped parallel delivery and status', async () => {
  const id = randomUUID()
  const opts = { ...basic, 'idempotency-key': id }
  for (const res of await Promise.all([
    request('simulations', opts, 'POST'),
    request('simulations', opts, 'POST'),
  ])) {
    assert.equal(res.status, 202)
    assert.deepEqual(await res.json(), { id })
  }
  await waitFor(async () => (await (await request('simulations/' + id, headers)).json()).applied === 9, 30000)
  const state = await (await request('simulations/' + id, headers)).json()
  assert.deepEqual([state.published, state.applied, state.rejected, state.failed], [9, 9, 0, 0])
  assert.equal(await count('runs'), 1)
  const data = await overview(id)
  assert.equal(data.totals.inventory_cost, '11939.00')
  assert.equal(data.totals.quantity, '73')
  await reconcile()
})
test('expire the server session and deny the same cookie', async () => {
  await pool.query("UPDATE sessions SET expires=now()-interval '1 second'")
  assert.equal((await request('ledger', headers)).status, 401)
})
test('lossless numeric JSON, out-of-range price and numeric broker coordinates', async () => {
  const original = event('DECIMAL', 3).replace('"unit_price":100', '"unit_price":0.10')
  const receipt = await publish('DECIMAL', original)
  assert.equal(typeof receipt.broker_offset, 'string')
  assert.equal((await stock('DECIMAL')).inventory_cost, '0.30')
  assert.match((await publish('DECIMAL', original.replace('0.10', '999999999.991'))).reason, /two decimal/)
  assert.equal((await stock('DECIMAL')).inventory_cost, '0.30')
  await reconcile()
})
test('browser writes require same origin, rate limit rejects the seventh simulation request', async () => {
  assert.equal(
    (await request('simulations', { ...basic, origin: 'https://invalid.example' }, 'POST')).status,
    403,
  )
  const login = await fetch(base + 'login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-stockline': '1', origin: process.env.APP_ORIGIN! },
    body: JSON.stringify({ id: 'review', password }),
  })
  const cookie = login.headers.get('set-cookie')!.split(';')[0]
  const auth = { cookie, origin: process.env.APP_ORIGIN!, 'x-stockline': '1' }
  for (let i = 0; i < 4; i++) assert.equal((await request('simulations', auth, 'POST')).status, 400)
  assert.equal((await request('simulations', auth, 'POST')).status, 429)
  assert.equal((await request('logout', auth, 'POST')).status, 204)
  assert.equal((await request('ledger', { cookie })).status, 401)
})
test('fresh broker can reuse offsets while logical IDs stay unique across restarts', async () => {
  const prior = process.env.STOCKLINE_BROKER_ID
  const receipt = {
    topic: 'inventory-events',
    partition: 0,
    offset: 0n,
    id: 'render-1',
    body: JSON.stringify({
      product_id: 'COLD',
      quantity: 5,
      unit_price: '2.00',
      event_type: 'purchase',
      timestamp: '2025-07-12T10:00:00Z',
    }),
  }
  try {
    process.env.STOCKLINE_BROKER_ID = randomUUID()
    assert.equal((await apply(receipt)).outcome, 'applied')
    assert.equal((await apply(receipt)).outcome, 'replay')
    process.env.STOCKLINE_BROKER_ID = randomUUID()
    assert.equal((await apply({ ...receipt, id: 'render-2' })).outcome, 'applied')
    assert.equal((await apply({ ...receipt, offset: 1n })).outcome, 'replay')
    assert.equal((await stock('COLD')).inventory_cost, '20.00')
    await reconcile()
  } finally {
    if (prior === undefined) delete process.env.STOCKLINE_BROKER_ID
    else process.env.STOCKLINE_BROKER_ID = prior
  }
})
