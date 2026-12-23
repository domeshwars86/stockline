import 'dotenv/config'
import pg from 'pg'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
export async function isolate() {
  const url = new URL(process.env.DATABASE_URL!)
  if (
    !['localhost', '127.0.0.1', 'db'].includes(url.hostname) ||
    !['127.0.0.1:19092', 'kafka:9092'].includes(process.env.KAFKA_BROKERS!)
  )
    throw Error('Tests require local infrastructure')
  const id = 'test_' + randomUUID().replaceAll('-', '')
  const c = new pg.Client({ connectionString: url.toString() })
  await c.connect()
  try {
    await c.query('CREATE DATABASE ' + id)
  } finally {
    await c.end()
  }
  url.pathname = '/' + id
  process.env.DATABASE_URL = url.toString()
  process.env.KAFKA_TOPIC = 'inventory-events-' + id
  process.env.KAFKA_GROUP = id
}
export async function waitFor(check: () => Promise<unknown> | boolean, ms = 20000) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (await check()) return
    await sleep(100)
  }
  throw Error('Timed out: ' + String(check).slice(0, 160))
}
