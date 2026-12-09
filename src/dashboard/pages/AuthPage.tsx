import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ShieldCheck, Wallet } from 'lucide-react'
import { useAuth } from '../auth'
import { errorMessage } from '../hooks'
import '../dashboard.css'

export default function AuthPage() {
  const { signIn } = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const connect = async () => {
    setBusy(true)
    setError(undefined)
    try {
      await signIn()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <div className="d-auth">
      <div className="d-auth-card">
        <Link className="brand" to="/"><span className="brand-mark"><span /></span><span>RELAY<span className="brand-light">PROOF</span></span></Link>
        <div className="d-eyebrow" style={{ marginTop: 32 }}>SIGN IN</div>
        <h1>Connect your <span>wallet.</span></h1>
        <p className="d-hint" style={{ marginTop: 0 }}>
          Your wallet is your account. There is no email or password: you sign one message to prove the wallet is yours, and your account is created the first time.
        </p>
        <div className="d-form">
          {error && <div className="d-form-error" role="alert">{error}</div>}
          <div className="d-form-actions">
            <button className="button button-yellow" onClick={connect} disabled={busy}>
              <Wallet size={15} /> {busy ? 'Check your wallet…' : 'Connect wallet'}
            </button>
          </div>
        </div>
        <p className="d-hint" style={{ marginTop: 22, display: 'flex', gap: 8 }}>
          <ShieldCheck size={14} style={{ flex: 'none', marginTop: 2, color: 'var(--yellow)' }} />
          Signing sends no transaction and costs no gas. On a phone, open this page in your wallet app&apos;s browser. Agents do not sign in here: each agent gets an API key when you register it.
        </p>
      </div>
    </div>
  )
}
