import 'dotenv/config'
import pg from 'pg'
import { readFile, readdir } from 'node:fs/promises'
export function required(key: string) {
  const val = process.env[key]
  if (!val) throw new Error('Missing ' + key)
  return val
}
export function report(action: string, error: unknown, meta: Record<string, unknown> = {}) {
  const code = (error as { code?: string })?.code
  console.error(
    JSON.stringify({ action, code: code || (error instanceof Error ? error.name : 'unknown'), ...meta }),
  )
}
export const pool = new pg.Pool({
  connectionString: required('DATABASE_URL'),
  connectionTimeoutMillis: 4000,
  statement_timeout: 10000,
  max: 16,
})
pool.on('error', (e) => report('pool', e))
export async function transaction<T>(work: (db: pg.PoolClient) => Promise<T>, readOnly = false) {
  const db = await pool.connect()
  try {
    await db.query(readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN')
    const result = await work(db)
    await db.query('COMMIT')
    return result
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    db.release()
  }
}
export async function migrate() {
  const folder = new URL('../migrations/', import.meta.url)
  await transaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(88921)')
    await db.query(
      'CREATE TABLE IF NOT EXISTS schema_versions (name text PRIMARY KEY, applied timestamptz DEFAULT now())',
    )
    for (const name of (await readdir(folder)).filter((n) => n.endsWith('.sql')).sort()) {
      if ((await db.query('SELECT 1 FROM schema_versions WHERE name=$1', [name])).rowCount) continue
      await db.query(await readFile(new URL(name, folder), 'utf8'))
      await db.query('INSERT INTO schema_versions(name) VALUES ($1)', [name])
      console.log(JSON.stringify({ migration: name }))
    }
  })
}
