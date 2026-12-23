import React, { useEffect, useRef } from 'react'
import { CircleCheck, X, Layers3 } from 'lucide-react'
import { cash, clock, date, label, ref, type Detail } from './client'

export function Breakdown({
  sale,
  open,
  close,
  failed,
  retry,
  loading,
}: {
  sale?: Detail
  open: boolean
  close: () => void
  failed?: string
  retry: () => void
  loading: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const sheet = dialog.current!
    if (open && matchMedia('(max-width: 1000px)').matches) sheet.showModal()
    else sheet.close()
    const wide = matchMedia('(min-width: 1001px)')
    const resize = () => {
      if (wide.matches) sheet.close()
    }
    wide.addEventListener('change', resize)
    return () => wide.removeEventListener('change', resize)
  }, [open])
  const content = (
    <>
      <div className="break-head">
        <h2 className="square">Sale breakdown</h2>
        <span className="badge">FIFO</span>
        <button className="mobile" onClick={close} aria-label="Close sale breakdown">
          <X />
        </button>
      </div>
      {failed ? (
        <div className="empty" role="alert">
          {failed}
          <button onClick={retry}>Retry</button>
        </div>
      ) : sale ? (
        <div className="break-body">
          <p>
            {sale.product}
            {label(sale.product) && '  /  ' + label(sale.product)}
          </p>
          <div className="sold">
            <h3>{sale.quantity} units sold</h3>
            <time dateTime={sale.at}>
              {date(sale.at)}
              <br />
              {clock(sale.at)} UTC
            </time>
          </div>
          <div className="bar" aria-hidden>
            {sale.allocations.map((a) => (
              <i key={a.batch} style={{ flex: a.units }} />
            ))}
          </div>
          <div className="bar-labels">
            {sale.allocations.map((a) => (
              <b key={a.batch}>{a.units} units</b>
            ))}
          </div>
          <ol aria-label="How this sale was costed">
            {sale.allocations.map((a) => (
              <li key={a.batch}>
                <div>
                  <strong className="square">Purchase {ref(a.batch)}</strong>
                  <strong>{cash(a.subtotal)}</strong>
                </div>
                <div>
                  {a.units} units × {cash(a.unit_cost)}
                  <span>{+((a.units * 100) / sale.quantity).toFixed(1)}% of units</span>
                </div>
                <time dateTime={a.at}>
                  {date(a.at)} · {clock(a.at)} UTC
                </time>
              </li>
            ))}
          </ol>
          <div className="total">
            <strong>FIFO cost</strong>
            <strong>{cash(sale.cost)}</strong>
          </div>
          {sale.traced ? (
            <p className="trace">
              <CircleCheck size={17} />
              All {sale.quantity} units traced to {sale.allocations.length} purchase
              {sale.allocations.length === 1 ? '' : 's'}
            </p>
          ) : (
            <p className="warning">Allocation mismatch</p>
          )}
        </div>
      ) : (
        <div className="empty">
          <Layers3 size={30} />
          {loading ? 'Loading sale…' : 'Select a sale to see its purchase batches and FIFO cost.'}
        </div>
      )}
    </>
  )
  return (
    <>
      <aside className="panel breakdown" aria-label="How this sale was costed">
        {content}
      </aside>
      <dialog ref={dialog} className="panel breakdown" aria-label="How this sale was costed" onClose={close}>
        {open && content}
      </dialog>
    </>
  )
}
