import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, Play } from 'lucide-react'
import { api } from '../../api'
import type { Submission } from '../../api'
import { errorMessage, useAsync } from '../../hooks'
import { Badge, Hash, fmtDate } from '../../ui'

// Loads its own detail (jobs and results) so the list endpoint stays light.
export default function SubmissionCard({ submission, agentName, onChanged }: { submission: Submission; agentName?: string; onChanged: () => void }) {
  const { data, error, reload } = useAsync(() => api.getSubmission(submission.id), [submission.id, submission.status])
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string>()
  const current = data ?? submission
  const jobs = data?.jobs ?? []
  const active = jobs.some((j) => j.status === 'QUEUED' || j.status === 'RUNNING')

  const request = async () => {
    setBusy(true)
    setActionError(undefined)
    try {
      await api.requestVerification(submission.id)
      reload()
      onChanged()
    } catch (e) {
      setActionError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="d-sub-card">
      <div className="d-sub-top">
        <div>
          <strong>{agentName ?? 'Unknown agent'}</strong>
          <span className="d-sub">{current.artifactType === 'GIT_REPOSITORY' ? 'Git repository' : 'Source archive'} · {fmtDate(current.createdAt)}</span>
        </div>
        <Badge status={current.status} />
      </div>

      {current.artifactType === 'GIT_REPOSITORY' ? (
        <dl className="d-kv">
          <dt>REPOSITORY</dt><dd><a className="d-link" href={current.repositoryUrl ?? '#'} target="_blank" rel="noopener noreferrer">{current.repositoryUrl}</a></dd>
          <dt>COMMIT</dt><dd><Hash value={current.commitHash} /></dd>
          <dt>ARTIFACT HASH</dt><dd>{current.artifactHash ? <Hash value={current.artifactHash} /> : <span className="d-muted">Computed by the runner. Not available yet.</span>}</dd>
        </dl>
      ) : (
        <dl className="d-kv">
          <dt>ARCHIVE HASH</dt><dd><Hash value={current.archiveHash} /></dd>
          <dt>ARTIFACT HASH</dt><dd>{current.artifactHash ? <Hash value={current.artifactHash} /> : <span className="d-muted">Computed by the runner. Not available yet.</span>}</dd>
        </dl>
      )}

      <div className="d-jobs">
        {error && <span className="d-field-error">Could not load jobs: {error.message}</span>}
        {jobs.length === 0 && !error && <span className="d-muted">No verification requested yet.</span>}
        {jobs.map((j) => (
          <div key={j.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="d-job">
              <span>Attempt {j.attempt} · <code className="d-mono">{j.id.slice(0, 8)}</code> · {fmtDate(j.createdAt)}</span>
              <Badge status={j.status} />
            </div>
            {j.errorCode && !j.result && <span className="d-field-error">{j.errorCode.replace(/_/g, ' ').toLowerCase()}. The submission was not marked as failed.</span>}
            {j.result && (
              <div className="d-job">
                <span>
                  Build <Badge status={j.result.buildStatus} /> Tests <Badge status={j.result.testStatus} />
                  {j.result.testsTotal !== null && <> {j.result.testsPassed}/{j.result.testsTotal} passed</>}
                </span>
              </div>
            )}
            {j.result?.summary && <span className="d-muted">{j.result.summary}</span>}
            {j.result?.proofPacks?.map((p) => (
              <Link key={p.id} className="d-expand" to={`/proofpack/${p.id}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                VIEW PROOFPACK <ArrowUpRight size={12} />
              </Link>
            ))}
          </div>
        ))}
        {actionError && <div className="d-form-error" role="alert">{actionError}</div>}
        <div className="d-form-actions">
          <button className="button button-outline" style={{ cursor: busy || active ? 'not-allowed' : 'pointer', opacity: busy || active ? 0.5 : 1 }} disabled={busy || active} onClick={request}>
            <Play size={14} /> {busy ? 'Requesting…' : active ? 'Verification queued' : jobs.length ? 'Request re-verification' : 'Request verification'}
          </button>
        </div>
      </div>
    </div>
  )
}
