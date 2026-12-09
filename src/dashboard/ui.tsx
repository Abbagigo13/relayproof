import { useState, type ReactNode } from 'react'
import { AlertTriangle, Check, ChevronLeft, ChevronRight, Copy, Inbox, RefreshCw } from 'lucide-react'
import type { Pagination } from './api'

type Tone = 'yellow' | 'cyan' | 'green' | 'red' | 'grey'

const STATUS_TONE: Record<string, Tone> = {
  DRAFT: 'grey', OPEN: 'yellow', SUBMITTED: 'cyan', VERIFYING: 'cyan', COMPLETED: 'green', FAILED: 'red', CANCELLED: 'grey',
  RECEIVED: 'grey', QUEUED: 'yellow', PASSED: 'green', REJECTED: 'red',
  RUNNING: 'cyan', SUCCEEDED: 'green', TIMED_OUT: 'red',
  UNVERIFIED: 'grey', PENDING: 'yellow', VERIFIED: 'green', SKIPPED: 'grey', ERROR: 'red',
}

export function Badge({ status }: { status: string }) {
  return <span className="d-badge" data-tone={STATUS_TONE[status] ?? 'grey'}>{status.replace('_', ' ')}</span>
}

export function PageHead({ index, title, accent, children }: { index: string; title: string; accent?: string; children?: ReactNode }) {
  return (
    <div className="d-page-head">
      <div>
        <div className="d-eyebrow">{index}</div>
        <h1>{title}{accent && <> <span>{accent}</span></>}</h1>
      </div>
      {children && <div className="d-page-actions">{children}</div>}
    </div>
  )
}

export function Panel({ title, meta, children, flush }: { title?: string; meta?: ReactNode; children: ReactNode; flush?: boolean }) {
  return (
    <section className="d-panel">
      {title && <header className="d-panel-head"><span>{title}</span>{meta && <span className="d-panel-meta">{meta}</span>}</header>}
      <div className={flush ? '' : 'd-panel-body'}>{children}</div>
    </section>
  )
}

export function Skeleton({ rows = 4 }: { rows?: number }) {
  return <div className="d-skel-wrap" aria-busy="true" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <div className="d-skel" key={i} />)}</div>
}

export function ErrorBox({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  return (
    <div className="d-state d-state-error" role="alert">
      <AlertTriangle size={20} />
      <strong>Could not load this data</strong>
      <p>{error.message}</p>
      {onRetry && <button className="button button-outline" onClick={onRetry}><RefreshCw size={14} /> Try again</button>}
    </div>
  )
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="d-state">
      <Inbox size={22} />
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

export function Pager({ pagination, onPage }: { pagination: Pagination; onPage: (page: number) => void }) {
  if (pagination.totalPages <= 1) return null
  const { page, totalPages, total } = pagination
  return (
    <div className="d-pager">
      <span>{total} TOTAL · PAGE {page} / {totalPages}</span>
      <div>
        <button className="d-icon-btn" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={16} /></button>
        <button className="d-icon-btn" aria-label="Next page" disabled={page >= totalPages} onClick={() => onPage(page + 1)}><ChevronRight size={16} /></button>
      </div>
    </div>
  )
}

export function Hash({ value, label }: { value: string | null | undefined; label?: string }) {
  const [copied, setCopied] = useState(false)
  if (!value) return <span className="d-muted">{label ? `${label}: ` : ''}not set</span>
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* clipboard unavailable */
    }
  }
  return (
    <span className="d-hash">
      <code title={value}>{value.length > 20 ? `${value.slice(0, 10)}…${value.slice(-8)}` : value}</code>
      <button className="d-icon-btn d-icon-btn-sm" onClick={copy} aria-label="Copy value">{copied ? <Check size={13} /> : <Copy size={13} />}</button>
    </span>
  )
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className="d-field">
      <span className="d-label">{label}</span>
      {children}
      {error ? <span className="d-field-error">{error}</span> : hint && <span className="d-hint">{hint}</span>}
    </label>
  )
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString(undefined, { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export function timeAgo(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}
