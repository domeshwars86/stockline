import { useEffect, useRef, useState } from 'react'
export interface Run {
  id: string
  number: number
  suffix: string
  published: number
  applied: number
  rejected: number
  failed: number
}
interface Stock {
  product: string
  quantity: string
  inventory_cost: string
  average_unit_cost: string | null
}
export interface Snapshot {
  stock: Stock[]
  runs: Run[]
  latest: string | null
  updated: string | null
  records: number
  totals: { quantity: string; inventory_cost: string; fifo_cost_sold: string }
}
export interface Entry {
  id: string
  product: string | null
  kind: 'purchase' | 'sale' | null
  quantity: number | null
  at: string
  cost: string | null
  unit_cost: string | null
  reason: string | null
  outcome: 'rejected' | 'applied'
}
export interface Page {
  rows: Entry[]
  next: string | null
}
export interface Detail {
  id: string
  product: string
  quantity: number
  at: string
  cost: string
  traced: boolean
  allocations: { batch: string; units: number; unit_cost: string; subtotal: string; at: string }[]
}
export function cash(v: string | null) {
  if (v === null) return '—'
  const [major, minor] = v.split('.')
  return '₹' + BigInt(major).toLocaleString('en-IN') + '.' + minor
}
export const clock = (iso: string, seconds = true) => iso.slice(11, seconds ? 19 : 16)
export const date = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
export const label = (id: string) =>
  (
    ({ PRD001: 'Alloy brackets', PRD002: 'Cable sleeves', PRD003: 'Motor housings' }) as Record<
      string,
      string
    >
  )[id.split('-')[0]] || ''
export const ref = (id: string) => id.padStart(2, '0')
export const expire = () => window.dispatchEvent(new Event('expired'))
export async function api<T>(path: string, body?: object, key?: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    credentials: 'same-origin',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
    ...(body
      ? {
          body: JSON.stringify(body),
          headers: {
            'Content-Type': 'application/json',
            'X-Stockline': '1',
            ...(key ? { 'Idempotency-Key': key } : {}),
          },
        }
      : {}),
  })
  if (response.status === 204) return undefined as T
  if (response.status === 401 && path !== 'login') expire()
  const result = await response.json()
  if (!response.ok) throw Error(result.error?.message || 'Unable to load data.')
  return result
}
export function useLive() {
  const [connection, setConnection] = useState('Connecting')
  const [version, refresh] = useState(0)
  const [retry, reconnect] = useState(0)
  useEffect(() => {
    let channel: EventSource | undefined,
      revision = '',
      last = Date.now(),
      connected = false
    const update = () => refresh((v) => v + 1)
    const receive = (msg: { revision: string; live: boolean }) => {
      if (!connected || revision !== msg.revision) update()
      last = Date.now()
      connected = true
      revision = msg.revision
      setConnection(msg.live ? 'Live' : 'Delayed')
    }
    const offline = () => {
      connected = false
      channel?.close()
      setConnection('Offline')
    }
    // Quick Tunnels buffer event streams. Poll a small authenticated revision
    // there, or when explicitly requested behind another buffering proxy.
    const polling =
      location.hostname.endsWith('.trycloudflare.com') ||
      new URLSearchParams(location.search).get('transport') === 'poll'
    const abort = new AbortController()
    let pending = false
    async function poll() {
      if (pending || !navigator.onLine) return
      pending = true
      try {
        const msg = await api<{ revision: string; live: boolean }>(
          'revision',
          undefined,
          undefined,
          abort.signal,
        )
        if (!abort.signal.aborted && navigator.onLine) receive(msg)
      } catch {
        connected = false
        if (!abort.signal.aborted) setConnection(navigator.onLine ? 'Stale' : 'Offline')
      } finally {
        pending = false
      }
    }
    function connect() {
      if (!navigator.onLine) return offline()
      channel?.close()
      setConnection('Reconnecting')
      if (polling) return void poll()
      channel = new EventSource('/api/stream')
      channel.addEventListener('expired', expire)
      channel.onmessage = (event) => receive(JSON.parse(event.data))
      channel.onerror = () => {
        connected = false
        setConnection(navigator.onLine ? 'Reconnecting' : 'Offline')
      }
    }
    connect()
    window.addEventListener('online', connect)
    window.addEventListener('offline', offline)
    const interval = setInterval(
      () => {
        if (!navigator.onLine) return offline()
        if (polling) return void poll()
        if (Date.now() - last > 10000) {
          last = Date.now()
          connected = false
          connect()
          setConnection('Stale')
        }
        if (!connected) update()
      },
      polling ? 1250 : 5000,
    )
    return () => {
      abort.abort()
      clearInterval(interval)
      channel?.close()
      window.removeEventListener('online', connect)
      window.removeEventListener('offline', offline)
    }
  }, [retry])
  return {
    connection,
    version,
    retry: () => {
      reconnect((n) => n + 1)
      refresh((v) => v + 1)
    },
  }
}
export function useData<T>(path: string | null, version: number) {
  const [state, set] = useState<{ path: string; data?: T; error?: string }>({ path: '' })
  const token = useRef(0)
  useEffect(() => {
    const seq = ++token.current
    if (!path) return
    const abort = new AbortController()
    api<T>(path, undefined, undefined, abort.signal)
      .then((data) => {
        if (seq === token.current) set({ path, data })
      })
      .catch(() => {
        if (!abort.signal.aborted && seq === token.current)
          set((prev) => ({
            path,
            data: prev.path === path ? prev.data : undefined,
            error: 'Could not refresh data.',
          }))
      })
    return () => abort.abort()
  }, [path, version])
  return state.path === path ? state : { data: undefined, error: undefined }
}
