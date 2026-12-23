import { Admin, Consumer, Producer, stringSerializers, stringDeserializers } from '@platformatic/kafka'
import { setTimeout as sleep } from 'node:timers/promises'
import { required, report } from './db.ts'
import { apply, type Delivery } from './ingest.ts'

export const topic = process.env.KAFKA_TOPIC || 'inventory-events'
if (process.env.KAFKA_USERNAME && process.env.KAFKA_TLS !== 'true')
  throw Error('Kafka credentials require TLS')
const settings = {
  clientId: 'stockline',
  bootstrapBrokers: required('KAFKA_BROKERS').split(','),
  retries: 3,
  timeout: 5000,
  retryDelay: 250,
  ...(process.env.KAFKA_TLS === 'true' ? { tls: {} } : {}),
  ...(process.env.KAFKA_USERNAME
    ? {
        sasl: {
          mechanism: 'PLAIN' as const,
          username: required('KAFKA_USERNAME'),
          password: required('KAFKA_PASSWORD'),
        },
      }
    : {}),
}
export async function bootstrap() {
  const admin = new Admin(settings)
  try {
    if (!(await admin.listTopics()).includes(topic)) {
      await admin.createTopics({
        topics: [topic],
        partitions: 3,
        replicas: Number(process.env.KAFKA_REPLICAS || 1),
      })
    }
    if (!(await admin.listTopics()).includes(topic)) throw Error('Topic unavailable')
    console.log(JSON.stringify({ topic, available: true }))
  } finally {
    await admin.close()
  }
}
export function makeProducer() {
  const producer = new Producer({
    ...settings,
    serializers: stringSerializers,
    idempotent: true,
    acks: -1,
    orderedSends: true,
    autocreateTopics: false,
    sendTimeout: 10000,
  })
  return {
    async publish(key: string, value: string, id?: string, run?: string) {
      const headers = new Map<string, string>()
      if (id) headers.set('event-id', id)
      if (run) headers.set('run-id', run)
      const result = await producer.send({ messages: [{ topic, key, value, headers }] })
      if (!result.offsets?.length) throw new Error('Publish not acknowledged')
      return result.offsets[0]
    },
    close: () => producer.close(true),
  }
}

export function startConsumer(
  groupId = process.env.KAFKA_GROUP || 'stockline-v1',
  handle: (d: Delivery) => Promise<unknown> = apply,
) {
  let stopping = false,
    healthy = false,
    lastBeat = 0,
    delay = 250
  let disconnect = async () => {}
  async function supervise() {
    while (!stopping) {
      const consumer = new Consumer({ ...settings, groupId, deserializers: stringDeserializers })
      disconnect = () => consumer.close(true)
      const down = () => {
        healthy = false
      }
      const up = () => {
        lastBeat = Date.now()
        healthy = true
      }
      consumer.on('consumer:group:join', up)
      consumer.on('consumer:group:rebalance', down)
      consumer.on('consumer:group:lost', down)
      consumer.on('consumer:heartbeat:error', down)
      consumer.on('consumer:heartbeat:end', up)
      try {
        const stream = await consumer.consume({
          topics: [topic],
          mode: 'committed',
          fallbackMode: 'earliest',
          autocommit: false,
          keepPositionsOnRebalance: false,
          heartbeatInterval: 1500,
          sessionTimeout: 10000,
          maxWaitTime: 250,
        })
        for await (const message of stream) {
          if (stopping) break
          const { partition, offset, headers, value } = message
          const meta = { topic, partition, offset: String(offset) }
          const result = await handle({
            topic,
            partition,
            offset,
            body: value ?? '',
            id: headers?.get('event-id'),
            run: headers?.get('run-id'),
          })
          await message.commit()
          console.log(JSON.stringify({ ...meta, result }))
          delay = 250
        }
      } catch (e) {
        if (!stopping) report('consume', e)
      } finally {
        down()
        await disconnect().catch(() => {})
        if (!stopping) {
          await sleep(delay)
          delay = Math.min(delay * 2, 8000)
        }
      }
    }
  }
  const task = supervise()
  return {
    ready: () => !stopping && healthy && Date.now() - lastBeat < 7500,
    async stop() {
      stopping = true
      await disconnect().catch(() => {})
      await task
    },
  }
}
