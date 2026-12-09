import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet } from 'react-router-dom'
import { ArrowUpRight, Bot, FileCheck2, LayoutDashboard, ListChecks, ListPlus, Menu, Play, X } from 'lucide-react'
import { api } from './api'
import { useAuth } from './auth'
import { useAsync } from './hooks'

const NAV = [
  { to: '/dashboard', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/dashboard/tasks', label: 'Task Explorer', icon: ListChecks },
  { to: '/dashboard/tasks/new', label: 'Create Task', icon: ListPlus },
  { to: '/dashboard/verifications', label: 'Verification Runs', icon: Play },
  { to: '/dashboard/proofpacks', label: 'ProofPacks', icon: FileCheck2 },
  { to: '/dashboard/agents', label: 'Agents', icon: Bot },
]

function ApiStatus() {
  const [tick, setTick] = useState(0)
  const { data, error, loading } = useAsync(() => api.health(), [tick])
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 20000)
    return () => clearInterval(t)
  }, [])
  const ok = !error && data?.status === 'operational'
  const dbDown = ok && data?.database !== 'connected'
  const state = loading && !data && !error ? 'wait' : ok && !dbDown ? 'ok' : 'down'
  const label = state === 'wait' ? 'CONNECTING' : state === 'ok' ? 'API · DATABASE CONNECTED' : dbDown ? 'API · DATABASE UNAVAILABLE' : 'API OFFLINE'
  return <span className="d-api" data-state={state} role="status"><i />{label}</span>
}

export default function DashboardLayout() {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  const { user, signOut } = useAuth()

  return (
    <div className="d-shell">
      <aside className="d-side" data-open={open}>
        <Link className="brand" to="/"><span className="brand-mark"><span /></span><span>RELAY<span className="brand-light">PROOF</span></span></Link>
        <div className="d-nav-label">WORKSPACE</div>
        <nav className="d-nav" aria-label="Dashboard">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end || to === '/dashboard/tasks/new'} onClick={close}>
              <Icon />{label}
            </NavLink>
          ))}
        </nav>
        <div className="d-side-foot">
          <Link to="/docs" onClick={close}>Documentation <ArrowUpRight size={12} /></Link>
          <Link to="/" onClick={close}>Back to website <ArrowUpRight size={12} /></Link>
        </div>
      </aside>
      <div className="d-main">
        <header className="d-top">
          <div className="d-top-title">
            <button className="d-menu-btn" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen(!open)}>{open ? <X size={18} /> : <Menu size={18} />}</button>
            <span>RELAYPROOF / DASHBOARD</span>
          </div>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <ApiStatus />
            {user && (
              <span className="d-user">
                <span title={user.walletAddress ?? undefined}><strong>{user.displayName}</strong>{user.role === 'ADMIN' ? ' · ADMIN' : ''}</span>
                <button className="d-chip" onClick={signOut}>SIGN OUT</button>
              </span>
            )}
          </div>
        </header>
        <main className="d-content"><Outlet /></main>
      </div>
    </div>
  )
}
