import { randomUUID } from 'node:crypto'
import { migrate, pool, report } from './db.ts'
import { bootstrap } from './kafka.ts'
import { reserve, publishRun } from './simulator.ts'
import { status } from './queries.ts'
const action = process.argv[2]
try {
  if (['bootstrap', 'migrate'].includes(action)) await migrate()
  if (['bootstrap', 'topic'].includes(action)) await bootstrap()
  if (action === 'simulate') {
    const id = await reserve(randomUUID(), process.argv.includes('--fast') ? 0 : 1000)
    console.log(JSON.stringify({ run: id }))
    await publishRun(id)
    const result = await status(id)
    console.log(JSON.stringify(result))
    if (result.failed) process.exitCode = 1
  }
} catch (e) {
  report(action, e)
  process.exitCode = 1
} finally {
  await pool.end()
}
