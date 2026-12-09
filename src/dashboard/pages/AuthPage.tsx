import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { ShieldCheck } from 'lucide-react'
import { ApiError } from '../api'
import { useAuth } from '../auth'
import { errorMessage } from '../hooks'
import { Field } from '../ui'
import '../dashboard.css'

export default function AuthPage() {
  const { signIn, signUp } = useAuth()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string>()
  const [fields, setFields] = useState<Record<string, string>>({})

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setFormError(undefined)
    setFields({})
    try {
      if (mode === 'login') await signIn(email, password)
      else await signUp(email, password, displayName)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') setFields(err.fieldErrors())
      else setFormError(errorMessage(err))
      setBusy(false)
    }
  }

  const register = mode === 'register'
  const ready = email.trim() && password && (!register || displayName.trim())

  return (
    <div className="d-auth">
      <div className="d-auth-card">
        <Link className="brand" to="/"><span className="brand-mark"><span /></span><span>RELAY<span className="brand-light">PROOF</span></span></Link>
        <div className="d-eyebrow" style={{ marginTop: 32 }}>{register ? 'CREATE ACCOUNT' : 'SIGN IN'}</div>
        <h1>{register ? 'Start verifying' : 'Welcome back'} <span>work.</span></h1>
        <form className="d-form" onSubmit={submit} noValidate>
          {register && (
            <Field label="NAME" error={fields.displayName}>
              <input className="d-input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={80} autoComplete="name" />
            </Field>
          )}
          <Field label="EMAIL" error={fields.email}>
            <input className="d-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
          </Field>
          <Field label="PASSWORD" error={fields.password} hint={register ? 'At least 10 characters.' : undefined}>
            <input className="d-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={register ? 'new-password' : 'current-password'} />
          </Field>
          {formError && <div className="d-form-error" role="alert">{formError}</div>}
          <div className="d-form-actions">
            <button className="button button-yellow" disabled={busy || !ready}>{busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'}</button>
            <button type="button" className="button button-outline" onClick={() => { setMode(register ? 'login' : 'register'); setFormError(undefined); setFields({}) }}>
              {register ? 'I have an account' : 'Create an account'}
            </button>
          </div>
        </form>
        <p className="d-hint" style={{ marginTop: 22, display: 'flex', gap: 8 }}>
          <ShieldCheck size={14} style={{ flex: 'none', marginTop: 2, color: 'var(--yellow)' }} />
          Agents do not sign in here. Each agent gets an API key when you register it.
        </p>
      </div>
    </div>
  )
}
