import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, ShieldCheck } from 'lucide-react'
import { api } from '../api'
import { useAsync } from '../hooks'
import { Badge, Empty, ErrorBox, Hash, PageHead, Panel, Pager, Skeleton, fmtDate } from '../ui'

const FILTERS = [
  { label: 'ALL', value: '' },
  { label: 'PASSED', value: 'true' },
  { label: 'FAILED', value: 'false' },
]

function EvaluatorCard() {
  const { data, error } = useAsync(() => api.evaluator(), [])
  if (error) return null
  return (
    <Panel title="EVALUATOR KEY">
      {!data ? <Skeleton rows={1} /> : data.activeSigner ? (
        <dl className="d-kv">
          <dt>ACTIVE SIGNER</dt><dd><Hash value={data.activeSigner} /></dd>
          <dt>STANDARD</dt><dd>EIP-712 typed data, domain {data.domain.name} v{data.domain.version}, chain {data.domain.chainId}</dd>
          <dt>KEYS</dt><dd>{data.keys.length} registered ({data.keys.filter((k) => k.status === 'RETIRED').length} retired)</dd>
        </dl>
      ) : (
        <p className="d-hint" style={{ margin: 0 }}>No evaluator key is registered yet. Start the issuer process to create one.</p>
      )}
    </Panel>
  )
}

export default function ProofPacks() {
  const [page, setPage] = useState(1)
  const [passed, setPassed] = useState('')
  const { data, error, loading, reload } = useAsync(() => api.listProofPacks({ page, limit: 15, passed: passed || undefined }), [page, passed])

  const pick = (v: string) => {
    setPassed(v)
    setPage(1)
  }

  return (
    <>
      <PageHead index="04 / EVIDENCE" title="ProofPack" accent="explorer." />
      <div className="d-stack">
        <Panel title="PROOFPACKS" meta={data ? `${data.pagination.total} MATCHING` : undefined} flush>
          <div className="d-filters" role="group" aria-label="Filter by result">
            {FILTERS.map((f) => <button key={f.label} className="d-chip" aria-pressed={passed === f.value} onClick={() => pick(f.value)}>{f.label}</button>)}
          </div>
          {error && !data ? <ErrorBox error={error} onRetry={reload} /> : loading && !data ? <Skeleton rows={5} /> : data && data.items.length === 0 ? (
            <Empty
              title={passed ? 'No ProofPacks with this result' : 'No ProofPacks yet'}
              action={<Link to="/dashboard/verifications" className="button button-outline">View verification runs</Link>}
            >
              {passed ? 'Try another filter.' : 'A ProofPack is issued after a verification run completes. Make sure the runner and the issuer processes are running.'}
            </Empty>
          ) : data && (
            <>
              <div className="d-table-wrap" style={{ opacity: loading ? 0.6 : 1 }}>
                <table className="d-table">
                  <thead><tr><th>TASK</th><th>RESULT</th><th>ARTIFACT HASH</th><th>SIGNER</th><th>ISSUED</th><th /></tr></thead>
                  <tbody>
                    {data.items.map((p) => (
                      <tr key={p.id}>
                        <td><Link className="d-link" to={`/dashboard/tasks/${p.taskId}`}>{p.taskTitle}</Link><span className="d-sub">pack {p.id.slice(0, 8)}</span></td>
                        <td><Badge status={p.passed ? 'PASSED' : 'FAILED'} /></td>
                        <td><Hash value={p.artifactHash} /></td>
                        <td><Hash value={p.signer} /></td>
                        <td className="d-muted">{fmtDate(p.createdAt)}</td>
                        <td style={{ textAlign: 'right' }}>
                          <Link className="d-expand" to={`/proofpack/${p.id}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>OPEN <ArrowUpRight size={12} /></Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager pagination={data.pagination} onPage={setPage} />
            </>
          )}
        </Panel>
        <EvaluatorCard />
        <p className="d-hint" style={{ display: 'flex', gap: 8, margin: 0 }}>
          <ShieldCheck size={14} style={{ flex: 'none', marginTop: 2, color: 'var(--yellow)' }} />
          A ProofPack shows that named checks ran against an exact source tree in a recorded environment. It does not prove the software is correct. Anyone with a pack id can open and verify it.
        </p>
      </div>
    </>
  )
}
