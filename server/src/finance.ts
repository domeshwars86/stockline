import { parse, isLosslessNumber } from 'lossless-json'
export type Movement = {
  product: string
  kind: 'purchase' | 'sale'
  units: number
  at: Date
  price: bigint | null
}
export type Batch = { id: string; remaining: number; unit_cost: string }
export class Rejection extends Error {}
function invalid(reason: string): never {
  throw new Rejection(reason)
}

export function decode(body: string): Movement {
  if (body.length > 16384) invalid('Event exceeds 16 KiB')
  let parsed: unknown
  try {
    parsed = parse(body)
  } catch {
    invalid('Invalid JSON')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) invalid('Expected a JSON object')
  const {
    product_id: product,
    event_type: kind,
    quantity,
    timestamp,
    unit_price,
  } = parsed as Record<string, unknown>
  if (typeof product !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(product))
    invalid('Invalid product ID (1–64 letters, digits, dots, underscores or hyphens)')
  if (kind !== 'sale' && kind !== 'purchase') invalid('Expected purchase or sale')
  if (
    !isLosslessNumber(quantity) ||
    !/^[1-9]\d{0,6}$/.test(quantity.value) ||
    Number(quantity.value) > 1000000
  )
    invalid('Quantity must be an integer from 1 to 1000000')
  if (
    typeof timestamp !== 'string' ||
    !/^[1-9]\d{3}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)$/.test(
      timestamp,
    )
  )
    invalid('Use ISO time with timezone and up to 3 fractional digits')
  const at = new Date(timestamp)
  if (
    !Number.isFinite(+at) ||
    new Date(timestamp.slice(0, 10)).toISOString().slice(0, 10) !== timestamp.slice(0, 10)
  )
    invalid('Invalid calendar timestamp')
  let price = null
  if (kind === 'purchase') {
    const raw = isLosslessNumber(unit_price)
      ? unit_price.value
      : typeof unit_price === 'string'
        ? unit_price
        : ''
    if (!/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(raw))
      invalid('Purchase price required in INR up to 999999999.99 with at most two decimal places')
    const [rupees, paise = ''] = raw.split('.')
    price = BigInt(rupees) * 100n + BigInt(paise.padEnd(2, '0'))
    if (price <= 0n) invalid('Purchase price must be positive')
  }
  return { product, kind, units: Number(quantity.value), at, price }
}

// The caller supplies open batches in locked (purchased, id) order.
export function allocate(units: number, batches: Batch[]) {
  let needed = units,
    cost = 0n
  const parts = []
  for (const batch of batches) {
    if (batch.remaining <= 0) continue
    const take = Math.min(needed, batch.remaining)
    const price = BigInt(batch.unit_cost)
    const subtotal = price * BigInt(take)
    parts.push({ batch: batch.id, units: take, price, subtotal })
    cost += subtotal
    needed -= take
    if (!needed) break
  }
  if (needed) invalid(`Insufficient stock: requested ${units}, available ${units - needed}`)
  return { cost, parts }
}
export function money(minor: bigint | string) {
  const n = BigInt(minor)
  return `${n / 100n}.${String(n % 100n).padStart(2, '0')}`
}
export function average(value: bigint, units: bigint) {
  return units ? money((value + units / 2n) / units) : null
}
