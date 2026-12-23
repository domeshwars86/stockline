import React from 'react'
import { ArrowDownLeft, ArrowUpRight, ChevronRight, CircleAlert } from 'lucide-react'
import { cash, clock, date, label, ref, type Snapshot, type Entry } from './client'

export function StockTable({
  stock,
  product,
  select,
}: {
  stock: Snapshot['stock']
  product: string
  select: (code: string) => void
}) {
  return (
    <section className="panel stock">
      <div className="panel-head">
        <h2>Product stock</h2>
        <span>
          {stock.length} product{stock.length === 1 ? '' : 's'}
        </span>
      </div>
      {stock.length ? (
        <table>
          <thead>
            <tr>
              <th>Product ID</th>
              <th>Product</th>
              <th>Units</th>
              <th>Inventory cost</th>
              <th>Avg. cost / unit</th>
            </tr>
          </thead>
          <tbody>
            {stock.map((s) => (
              <tr
                key={s.product}
                className={product === s.product ? 'selected' : ''}
                onClick={() => select(s.product)}
              >
                <td>
                  <button aria-pressed={product === s.product} aria-label={'Filter by ' + s.product}>
                    {s.product}
                  </button>
                </td>
                <td>{label(s.product) || '—'}</td>
                <td>
                  {s.quantity}
                  <span className="card-only"> units</span>
                </td>
                <td>
                  <strong>{cash(s.inventory_cost)}</strong>
                </td>
                <td>
                  <span className="card-only">Avg. </span>
                  {cash(s.average_unit_cost)}
                  <span className="card-only"> / unit</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="empty">
          <strong>No stock yet</strong>Run 9 events to receive the first purchase batches.
        </div>
      )}
    </section>
  )
}

export function Transactions({
  rows,
  selected,
  select,
  full,
}: {
  rows: Entry[]
  selected: string | null
  select: (id: string) => void
  full: boolean
}) {
  return (
    <table className="transactions">
      <thead>
        <tr>
          <th>Time · UTC</th>
          <th>Product ID</th>
          <th>Type</th>
          <th>Units</th>
          <th>Unit price</th>
          <th title="Purchase value or FIFO cost sold">Cost</th>
          <th aria-label="Inspect" />
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const sale = row.kind === 'sale',
            bad = row.outcome === 'rejected'
          const type = bad ? 'Rejected' : sale ? 'Sale' : 'Purchase'
          const Icon = bad ? CircleAlert : sale ? ArrowUpRight : ArrowDownLeft
          return (
            <tr
              key={row.id}
              className={
                bad ? 'rejected' : sale ? 'sale ' + (selected === row.id ? 'selected' : '') : 'purchase'
              }
              onClick={() => {
                if (sale && !bad) select(row.id)
              }}
            >
              <td>
                <time dateTime={row.at}>
                  {full && <span>{date(row.at)} </span>}
                  {clock(row.at)}
                  <span className="card-only"> UTC</span>
                </time>
              </td>
              <td>{row.product || '—'}</td>
              <td>
                {sale && !bad ? (
                  <button
                    aria-label={'Inspect sale ' + ref(row.id) + ' of ' + row.quantity + ' units'}
                    aria-pressed={selected === row.id}
                  >
                    <Icon />
                    {type}
                    <small>#{ref(row.id)}</small>
                  </button>
                ) : (
                  <span>
                    <Icon />
                    {type} <small>#{ref(row.id)}</small>
                  </span>
                )}
              </td>
              <td>
                {bad ? '—' : (sale ? '−' : '+') + row.quantity}
                <span className="card-only">
                  {!bad && ' units'}
                  {row.unit_cost && ' × ' + cash(row.unit_cost)}
                </span>
              </td>
              <td>{row.unit_cost ? cash(row.unit_cost) : '—'}</td>
              <td>
                <strong>{cash(row.cost)}</strong>
              </td>
              <td>
                {sale && !bad && <ChevronRight />}
                {bad && <span className="reason">{row.reason}</span>}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
