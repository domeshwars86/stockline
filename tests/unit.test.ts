import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allocate, average, decode, money, type Batch } from '../server/src/finance.ts'
const raw =
  '{"product_id":"PRD001","event_type":"purchase","quantity":3,"timestamp":"2025-07-12T15:30:00+05:30","unit_price":0.10}'
test('lossless numeric price, timezone, ignored sale price', () => {
  const event = decode(raw)
  assert.equal(event.at.toISOString(), '2025-07-12T10:00:00.000Z')
  assert.equal(money(event.price! * 3n), '0.30')
  assert.equal(decode(raw.replace('purchase', 'sale')).price, null)
  assert.equal(decode(raw.replace('0.10', '999999999.99')).price, 99999999999n)
})
test('invalid fields, integer limits, rounding traps and calendar checks', () => {
  for (const [before, after] of [
    ['PRD001', ' '],
    ['PRD001', 'a'.repeat(65)],
    ['purchase', 'return'],
    [':3,', ':0,'],
    [':3,', ':1.2,'],
    [':3,', ':1000001,'],
    ['0.10', '-1'],
    ['0.10', '0'],
    ['0.10', '1.001'],
    ['0.10', '1.000000000000000001'],
    ['0.10', '1000000000'],
    ['0.10', '1e9'],
    ['0.10', 'null'],
    ['+05:30', ''],
    ['07-12', '02-30'],
    ['+05:30', '+20:00'],
  ]) {
    assert.throws(() => decode(raw.replace(before, after)), after)
  }
  assert.throws(() => decode('{'), /Invalid JSON/)
})
test('weighted average, display rounding and undefined depleted average', () => {
  assert.equal(average(860000n, 80n), '107.50')
  assert.equal(average(1n, 2n), '0.01')
  assert.equal(average(0n, 0n), null)
  assert.equal(money(99999999999000000n), '999999999990000.00')
})
for (const [name, request, portions] of [
  ['partial single batch', 2, [2]],
  ['exact single batch', 4, [4]],
  ['three batches', 11, [4, 5, 2]],
  ['depletion', 15, [4, 5, 6]],
] as const) {
  test(name + ' preserves quantity, cost and equal-time order', () => {
    const batches: Batch[] = [4, 5, 6].map((remaining, i) => ({
      id: String(i),
      remaining,
      unit_cost: String(10 + i),
    }))
    const sale = allocate(request, batches)
    assert.deepEqual(
      sale.parts.map((p) => p.units),
      portions,
    )
    assert.deepEqual(
      sale.parts.map((p) => p.batch),
      portions.map((_, i) => String(i)),
    )
    assert.equal(
      sale.parts.reduce((sum, p) => sum + p.subtotal, 0n),
      sale.cost,
    )
    assert.equal(
      sale.parts.reduce((sum, p) => sum + p.units, 0),
      request,
    )
    const left = batches.map((b, i) => b.remaining - (portions[i] || 0))
    assert.equal(left.reduce((a, b) => a + b, 0) + request, 15)
    assert.equal(left.reduce((n, q, i) => n + BigInt(q) * BigInt(10 + i), 0n) + sale.cost, 167n)
  })
}
test('oversell leaves input unchanged and isolated', () => {
  const a = [{ id: 'a', remaining: 1, unit_cost: '1000' }],
    b = [{ id: 'b', remaining: 100, unit_cost: '100' }]
  assert.throws(() => allocate(2, a), /available 1/)
  assert.equal(a[0].remaining, 1)
  assert.equal(allocate(2, b).cost, 200n)
})
