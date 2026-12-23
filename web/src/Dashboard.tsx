import React, { useState, useRef, useEffect } from 'react'
import { ArrowRight, Clock3, LogOut, Menu, Play, Search, X } from 'lucide-react'
import {
  api,
  cash,
  clock,
  date,
  ref,
  useLive,
  useData,
  type Snapshot,
  type Run,
  type Page,
  type Detail,
} from './client'
import { Brand } from './main'
import { Breakdown } from './Breakdown'
import { StockTable, Transactions } from './Tables'

function Progress({ run }: { run?: Run }) {
  const done = run ? run.applied + run.rejected : 0
  return (
    <div className="progress" role="status">
      <span>{run ? 'Demo run ' + ref(String(run.number)) : 'Simulation'}</span>
      <strong className="square">
        {!run
          ? 'Ready to run'
          : run.failed
            ? run.failed + ' failed'
            : run.rejected
              ? run.rejected + ' rejected'
              : run.applied + ' of 9 posted'}
      </strong>
      <div className="segments">
        {Array.from({ length: 9 }, (_, i) => (
          <i key={i} className={i < done ? 'done' : run && i < run.published ? 'sent' : ''} />
        ))}
      </div>
      {run && done < 9 && !run.failed && (
        <small>
          {run.published} published · {run.applied} applied
        </small>
      )}
    </div>
  )
}
function Summary({ snapshot, run }: { snapshot: Snapshot; run?: Run }) {
  return (
    <section className="summary" aria-label="Stock totals">
      <div>
        <span>Inventory value</span>
        <strong>{cash(snapshot.totals.inventory_cost)}</strong>
      </div>
      <div>
        <span>Units on hand</span>
        <strong>{snapshot.totals.quantity}</strong>
      </div>
      <div>
        <span>FIFO cost sold</span>
        <strong>{cash(snapshot.totals.fifo_cost_sold)}</strong>
      </div>
      <Progress run={run} />
    </section>
  )
}
const filters = [
  ['', 'All'],
  ['purchase', 'Purchases'],
  ['sale', 'Sales'],
  ['rejected', 'Rejected'],
]
export function Dashboard({ logout }: { logout: () => void }) {
  const [full, setFull] = useState(location.pathname === '/ledger')
  const [menu, setMenu] = useState(false),
    [sheet, setSheet] = useState(false)
  const [product, setProduct] = useState(''),
    [search, setSearch] = useState(''),
    [kind, setKind] = useState('')
  const [scope, setScope] = useState(''),
    [picked, pick] = useState<string | null>(null)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const requestKey = useRef('')
  const { connection, version, retry } = useLive()
  const overview = useData<Snapshot>('overview' + (scope ? '?run=' + scope : ''), version)
  const snapshot = overview.data
  const run = snapshot?.runs.find((r) => r.id === scope) || snapshot?.runs[0]
  const running = run && run.applied + run.rejected + run.failed < 9
  const [previous, setPrevious] = useState<{ cursor: string; records: number; history: string[] } | null>(
    null,
  )
  const params = new URLSearchParams({
    product,
    search: full ? search : '',
    kind: full ? kind : '',
    limit: full ? '5' : '4',
  })
  if (scope) params.set('run', scope)
  if (previous?.cursor) params.set('cursor', previous.cursor)
  const ledger = useData<Page>('ledger?' + params.toString(), previous ? 0 : version)
  const selected = picked || snapshot?.latest || null
  const [saleRetry, setSaleRetry] = useState(0)
  const detail = useData<Detail>(selected ? 'sales/' + selected : null, saleRetry)
  const stale = overview.error || ledger.error
  const state = connection === 'Live' && stale ? 'Stale' : connection
  function changeScope(id: string) {
    setScope(id)
    setPrevious(null)
    setProduct('')
    setKind('')
    setSearch('')
    pick(null)
  }
  function navigate(toLedger: boolean, write = true) {
    setMenu(false)
    setFull(toLedger)
    setPrevious(null)
    setSearch('')
    setKind('')
    if (write) history.pushState(null, '', toLedger ? '/ledger' : '/')
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    const pop = () => navigate(location.pathname === '/ledger', false)
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(false)
    }
    window.addEventListener('popstate', pop)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('popstate', pop)
      window.removeEventListener('keydown', esc)
    }
  }, [])
  async function simulate() {
    if (busy || running) return
    setBusy(true)
    setError('')
    setMenu(false)
    requestKey.current ||= crypto.randomUUID()
    try {
      const { id } = await api<{ id: string }>('simulations', {}, requestKey.current)
      requestKey.current = ''
      changeScope(id)
      if (full) navigate(false)
    } catch (e) {
      setError(
        e instanceof Error && e.name === 'Error'
          ? e.message
          : 'Could not confirm the run. Retry with the same request.',
      )
    } finally {
      setBusy(false)
    }
  }
  async function signOut() {
    try {
      await api('logout', {})
      history.replaceState(null, '', '/')
      logout()
    } catch {
      setError('Could not sign out. Reconnect and try again.')
    }
  }
  const start = (
    <button
      className="primary run"
      disabled={busy || !!running || state !== 'Live' || !snapshot}
      onClick={simulate}
    >
      <Play fill="currentColor" size={14} />
      {busy ? 'Starting…' : running ? 'Running…' : 'Run 9 events'}
    </button>
  )
  const clear = (
    <button
      className="chip"
      onClick={() => {
        setProduct('')
        setPrevious(null)
      }}
    >
      {product}
      <X size={16} />
      <span className="sr">Clear product</span>
    </button>
  )
  const page = ledger.data
  return (
    <>
      <a className="skip" href="#content">
        Skip to inventory
      </a>
      <header>
        <div className="wrap nav">
          <Brand />
          <nav className={menu ? 'expanded' : ''}>
            <button aria-current={!full ? 'page' : undefined} onClick={() => navigate(false)}>
              Overview
            </button>
            <button aria-current={full ? 'page' : undefined} onClick={() => navigate(true)}>
              Ledger
            </button>
            <button className="mobile" onClick={signOut}>
              Sign out <LogOut size={18} />
            </button>
          </nav>
          <span className={'status ' + (state === 'Live' ? 'live' : '')} role="status">
            {state}
          </span>
          {start}
          <button className="logout" onClick={signOut}>
            Sign out <LogOut size={19} />
          </button>
          <button
            className="mobile menu"
            aria-label="Menu"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          >
            {menu ? <X /> : <Menu />}
          </button>
        </div>
      </header>
      <main className="wrap dashboard" id="content" tabIndex={-1}>
        <div className="eyebrow">Trading inventory</div>
        <div className="title">
          <h1>
            {full ? 'Transaction ledger' : 'Inventory overview'}
            <em>.</em>
          </h1>
          <div className="scope">
            {snapshot && snapshot.runs.length > 0 && (
              <select
                aria-label="Totals and ledger scope"
                value={scope}
                onChange={(e) => changeScope(e.target.value)}
              >
                <option value="">All inventory</option>
                {snapshot.runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    Run {ref(String(r.number))}
                    {r.suffix ? ' · ' + r.suffix.slice(1) : ''}
                  </option>
                ))}
              </select>
            )}
            {snapshot?.updated && (
              <time dateTime={snapshot.updated} aria-label="Last committed update">
                <Clock3 size={16} />
                {date(snapshot.updated)} · {clock(snapshot.updated)} UTC
              </time>
            )}
          </div>
        </div>
        {!full && <div className="small-start">{start}</div>}
        {(error || stale || state !== 'Live') && (
          <div className="notice" role="alert">
            {error ||
              stale ||
              (state === 'Offline'
                ? 'Disconnected. Showing last available data.'
                : state === 'Delayed'
                  ? 'Kafka unavailable. Updates delayed.'
                  : state + '…')}
            <button
              onClick={() => {
                setError('')
                setPrevious(null)
                retry()
              }}
            >
              Retry
            </button>
          </div>
        )}
        {run && (run.failed > 0 || run.rejected > 0) && (
          <div className="notice" role="alert">
            {run.published} published · {run.applied} applied · {run.rejected} rejected · {run.failed} failed
          </div>
        )}
        {!snapshot && !overview.error && <p role="status">Loading inventory…</p>}
        {snapshot && !full && <Summary snapshot={snapshot} run={run} />}
        {snapshot && (
          <div className={'columns ' + (full ? 'ledger-page' : '')}>
            <div className="left">
              {!full && (
                <StockTable
                  stock={snapshot.stock}
                  product={product}
                  select={(code) => setProduct(code === product ? '' : code)}
                />
              )}
              <section className="panel ledger">
                {full ? (
                  <div className="filters">
                    <div className="search">
                      <Search size={18} />
                      <input
                        aria-label="Search ledger"
                        placeholder="Search by product ID or #reference"
                        value={search}
                        maxLength={64}
                        onChange={(e) => {
                          setSearch(e.target.value)
                          setPrevious(null)
                        }}
                      />
                    </div>
                    <div className="pills">
                      {filters.map(([v, text]) => (
                        <button
                          key={v}
                          aria-pressed={kind === v}
                          onClick={() => {
                            setKind(v)
                            setPrevious(null)
                          }}
                        >
                          {text}
                        </button>
                      ))}
                      {product && clear}
                    </div>
                  </div>
                ) : (
                  <div className="panel-head">
                    <h2>Recent transactions</h2>
                    <button onClick={() => navigate(true)}>
                      View ledger <ArrowRight size={17} />
                    </button>
                  </div>
                )}
                {!full && product && clear}
                {previous && snapshot.records > previous.records && (
                  <button onClick={() => setPrevious(null)}>New records · Show latest</button>
                )}
                {!page ? (
                  <p role="status">{ledger.error || 'Loading transactions…'}</p>
                ) : page.rows.length ? (
                  <Transactions
                    full={full}
                    rows={page.rows}
                    selected={selected}
                    select={(id) => {
                      pick(id)
                      setSheet(true)
                    }}
                  />
                ) : (
                  <div className="empty">
                    {snapshot.records === 0
                      ? 'Purchases and sales will appear here.'
                      : 'No matching transactions.'}
                  </div>
                )}
                {full && page && (
                  <div className="pager">
                    {previous && (
                      <button
                        onClick={() =>
                          setPrevious(
                            previous.history.length
                              ? {
                                  ...previous,
                                  cursor: previous.history.at(-1)!,
                                  history: previous.history.slice(0, -1),
                                }
                              : null,
                          )
                        }
                      >
                        Newer
                      </button>
                    )}
                    {page.next && (
                      <button
                        onClick={() =>
                          setPrevious({
                            cursor: page.next!,
                            records: previous?.records ?? snapshot.records,
                            history: previous ? [...previous.history, previous.cursor] : [],
                          })
                        }
                      >
                        Older <ArrowRight size={16} />
                      </button>
                    )}
                  </div>
                )}
                {full && (
                  <p className="note">
                    Purchase cost = units × price. Sale cost uses the oldest available units first.
                  </p>
                )}
              </section>
            </div>
            <Breakdown
              sale={detail.data}
              open={sheet}
              close={() => setSheet(false)}
              failed={detail.error}
              retry={() => setSaleRetry((n) => n + 1)}
              loading={!!selected}
            />
          </div>
        )}
      </main>
    </>
  )
}
