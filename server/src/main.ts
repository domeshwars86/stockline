import { pool, report } from './db.ts'
import { startConsumer } from './kafka.ts'
import { createApp } from './api.ts'
const worker = startConsumer()
const api = createApp(worker.ready)
const port = Number(process.env.PORT || 3000)
const server = api.app.listen(port, process.env.HOST || '127.0.0.1', () =>
  console.log(JSON.stringify({ port })),
)
let closing = false
async function shutdown() {
  if (closing) return
  closing = true
  setTimeout(() => process.exit(1), 25000).unref()
  const closed = new Promise((resolve) => server.close(resolve))
  await Promise.all([api.stop(), closed])
  await worker.stop()
  await pool.end()
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () =>
    shutdown().catch((e) => {
      report('shutdown', e)
      process.exitCode = 1
    }),
  )
