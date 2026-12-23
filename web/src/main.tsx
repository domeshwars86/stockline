import React, { useState, useEffect, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowRight } from 'lucide-react'
import '@fontsource-variable/manrope/index.css'
import './style.css'
import { api } from './client'
import { Dashboard } from './Dashboard'

export function Brand() {
  return (
    <span className="brand">
      <img src="/mark.svg" width="34" height="34" alt="" />
      Stockline
    </span>
  )
}
function Login({ onLogin, expired }: { onLogin: () => void; expired: boolean }) {
  const [visible, show] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(expired ? 'Session expired. Please sign in again.' : '')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fields = new FormData(e.currentTarget)
    setBusy(true)
    setError('')
    try {
      await api('login', Object.fromEntries(fields))
      onLogin()
    } catch (err) {
      setError(
        err instanceof Error && err.name === 'Error'
          ? err.message
          : 'Unable to sign in. Check your connection and retry.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <header>
        <div className="wrap nav">
          <Brand />
          <span className="caption">Inventory management</span>
        </div>
      </header>
      <main className="wrap login">
        <section>
          <div className="eyebrow">Inventory operations</div>
          <h1>
            Stock in.
            <br />
            <em>Costs traced.</em>
          </h1>
          <p>See what’s on hand and which purchases make up the cost of each sale.</p>
        </section>
        <form className="panel signin" onSubmit={submit}>
          <strong className="square">Stockline</strong>
          <h2>Sign in</h2>
          <p>Use the credentials shared with you.</p>
          <label htmlFor="user">User ID</label>
          <input
            id="user"
            name="id"
            placeholder="Enter your ID"
            autoComplete="username"
            required
            autoFocus
            maxLength={80}
          />
          <label htmlFor="password">Password</label>
          <div className="password">
            <input
              id="password"
              name="password"
              placeholder="Enter your password"
              autoComplete="current-password"
              type={visible ? 'text' : 'password'}
              required
              maxLength={72}
            />
            <button type="button" onClick={() => show(!visible)}>
              {visible ? 'Hide' : 'Show'}
            </button>
          </div>
          {error && (
            <div className="warning" role="alert">
              {error}
            </div>
          )}
          <button className="primary" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'} <ArrowRight size={18} />
          </button>
        </form>
      </main>
    </>
  )
}
function App() {
  const [session, set] = useState<'loading' | 'signed' | 'guest' | 'expired' | 'failed'>('loading')
  function check() {
    api<{ user: string | null }>('session')
      .then((s) => set(s.user ? 'signed' : 'guest'))
      .catch(() => set('failed'))
  }
  useEffect(() => {
    check()
    const onExpire = () => set('expired')
    window.addEventListener('expired', onExpire)
    return () => window.removeEventListener('expired', onExpire)
  }, [])
  if (session === 'loading' || session === 'failed')
    return (
      <main className="centered" role="status">
        {session === 'loading' ? (
          'Opening Stockline…'
        ) : (
          <>
            Can’t reach Stockline. <button onClick={check}>Retry</button>
          </>
        )}
      </main>
    )
  if (session === 'signed') return <Dashboard logout={() => set('guest')} />
  return <Login expired={session === 'expired'} onLogin={() => set('signed')} />
}
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
