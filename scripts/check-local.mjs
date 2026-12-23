import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
const base = 'http://localhost:3000'
const [user, pass] = readFileSync('.private/login.txt', 'utf8')
  .trim()
  .split(/\r?\n/)
  .map((line) => line.split(': ')[1])
const headers = { Authorization: 'Basic ' + Buffer.from(user + ':' + pass).toString('base64') }
const get = async (path, auth = false) =>
  fetch(base + path, { headers: auth ? headers : {}, redirect: 'error', signal: AbortSignal.timeout(8000) })
const json = async (path) => {
  const r = await get('/api/' + path, true)
  assert.equal(r.status, 200, path)
  return r.json()
}
for (let i = 0; i < 45; i++) {
  if (
    await get('/api/ready').then(
      (r) => r.ok,
      () => false,
    )
  )
    break
  await sleep(1500)
}
assert.equal((await get('/')).status, 200)
assert.equal((await get('/api/overview')).status, 401)
assert.equal((await get('/api/health')).status, 200)
assert.equal((await get('/api/ready')).status, 200)
const info = await json('overview')
console.log('Home 200, health 200, ready 200, protected overview 401, Basic overview 200.')
console.log('All inventory', info.totals, 'Records', info.records)
if (process.argv.includes('--demo')) {
  const run = info.runs[0]
  assert.ok(run)
  const data = await json('overview?run=' + run.id)
  const detail = await json('sales/' + data.latest)
  assert.deepEqual(data.totals, {
    quantity: '73',
    inventory_cost: '11939.00',
    purchases: '22120.00',
    fifo_cost_sold: '10181.00',
  })
  assert.equal(data.records, 9)
  assert.equal(run.published, 9)
  assert.equal(run.applied, 9)
  assert.equal(detail.traced, true)
  assert.equal(detail.cost, '3075.00')
  assert.deepEqual(
    detail.allocations.map((a) => [a.units, a.unit_cost, a.subtotal]),
    [
      [20, '120.00', '2400.00'],
      [5, '135.00', '675.00'],
    ],
  )
  console.log(JSON.stringify({ run, data: data.stock, detail }, null, 2))
}
