import { Fragment, useState } from 'react'
import { api, JOB_STATUSES } from '../api'
import { useAsync } from '../hooks'
import { Badge, Empty, ErrorBox, Hash, PageHead, Panel, Pager, Skeleton, fmtDate } from '../ui'

function Logs({ id }: { id: string }) {
  const [state, setState] = useState<{ text?: string; error?: string; loading?: boolean }>()
  const load = async () => {
    setState({ loading: true })
    try {
      const res = await api.getVerificationLogs(id)
      setState({ text: res.available ? res.log : 'No log was recorded for this job yet.' })
    } catch (e) {
      setState({ error: e instanceof Error ? e.message : 'Could not load logs.' })
    }
  }
  return (
    <div style={{ marginTop: 12 }}>
      {!state && <button className="button button-outline" style={{ cursor: 'pointer' }} onClick={load}>View execution log</button>}
      {state?.loading && <span className="d-muted">Loading…</span>}
      {state?.error && <span className="d-field-error">{state.error}</span>}
      {state?.text !== undefined && <pre className="d-pre">{state.text}</pre>}
    </div>
  )
}

function JobDetail({ id }: { id: string }) {
  const { data, error, loading, reload } = useAsync(() => api.getVerification(id), [id])
  if (error) return <ErrorBox error={error} onRetry={reload} />
  if (loading || !data) return <Skeleton rows={2} />
  const r = data.result
  return (
    <div style={{ padding: '4px 0' }}>
      <dl className="d-kv">
        <dt>JOB ID</dt><dd><Hash value={data.id} /></dd>
        <dt>SUBMISSION</dt><dd><Hash value={data.submissionId} /></dd>
        <dt>RUNNER</dt><dd>{data.runnerVersion ?? <span className="d-muted">No runner has picked up this job.</span>}</dd>
        <dt>STARTED</dt><dd>{fmtDate(data.startedAt)}</dd>
        <dt>COMPLETED</dt><dd>{fmtDate(data.completedAt)}</dd>
        {data.errorCode && (<><dt>ERROR</dt><dd>{data.errorCode}</dd></>)}
        <dt>RESULT</dt>
        <dd>
          {r ? (
            <span style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <span>Build</span> <Badge status={r.buildStatus} /> <span>Tests</span> <Badge status={r.testStatus} />
              {r.testsTotal !== null && <span>{r.testsPassed}/{r.testsTotal} passed</span>}
              {r.exitCode !== null && <span className="d-muted">exit {r.exitCode}</span>}
              {r.durationMs !== null && <span className="d-muted">{(r.durationMs / 1000).toFixed(1)}s</span>}
            </span>
          ) : <span className="d-muted">{data.errorCode ? 'No result. The submission was not marked as failed.' : 'No result recorded.'}</span>}
        </dd>
        {r?.summary && (<><dt>SUMMARY</dt><dd>{r.summary}</dd></>)}
        {r?.environmentHash && (<><dt>ENVIRONMENT HASH</dt><dd><Hash value={r.environmentHash} /></dd></>)}
        {r?.reportHash && (<><dt>REPORT HASH</dt><dd><Hash value={r.reportHash} /></dd></>)}
      </dl>
      <Logs id={data.id} />
    </div>
  )
}

export default function VerificationRuns() {
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('')
  const [openId, setOpenId] = useState<string>()
  const { data, error, loading, reload } = useAsync(() => api.listVerifications({ page, limit: 15, status: status || undefined }), [page, status])

  const pick = (s: string) => {
    setStatus(s)
    setPage(1)
    setOpenId(undefined)
  }

  return (
    <>
      <PageHead index="03 / VERIFICATION" title="Verification" accent="runs." />
      <div className="d-notice d-notice-cyan">
        <strong>Jobs are run by the runner worker</strong>
        A separate runner process picks up QUEUED jobs and executes each submission in a disposable container. If jobs stay QUEUED, the runner is not running (start it with <code>npm run runner</code> in <code>backend/</code>). Execution logs are visible to the task owner only.
      </div>
      <Panel title="VERIFICATION JOBS" meta={data ? `${data.pagination.total} MATCHING` : undefined} flush>
        <div className="d-filters" role="group" aria-label="Filter by status">
          <button className="d-chip" aria-pressed={status === ''} onClick={() => pick('')}>ALL</button>
          {JOB_STATUSES.map((s) => <button key={s} className="d-chip" aria-pressed={status === s} onClick={() => pick(s)}>{s.replace('_', ' ')}</button>)}
        </div>
        {error && !data ? <ErrorBox error={error} onRetry={reload} /> : loading && !data ? <Skeleton rows={5} /> : data && data.items.length === 0 ? (
          <Empty title={status ? 'No jobs with this status' : 'No verification jobs yet'}>
            {status ? 'Try another filter.' : 'Open a task, submit an artifact and request verification.'}
          </Empty>
        ) : data && (
          <>
            <div className="d-table-wrap" style={{ opacity: loading ? 0.6 : 1 }}>
              <table className="d-table">
                <thead><tr><th>JOB</th><th>STATUS</th><th>ATTEMPT</th><th>CREATED</th><th /></tr></thead>
                <tbody>
                  {data.items.map((j) => (
                    <Fragment key={j.id}>
                      <tr>
                        <td><code className="d-mono">{j.id.slice(0, 8)}</code><span className="d-sub">submission {j.submissionId.slice(0, 8)}</span></td>
                        <td><Badge status={j.status} /></td>
                        <td className="d-num">{j.attempt}</td>
                        <td className="d-muted">{fmtDate(j.createdAt)}</td>
                        <td style={{ textAlign: 'right' }}>
                          <button className="d-expand" aria-expanded={openId === j.id} onClick={() => setOpenId(openId === j.id ? undefined : j.id)}>{openId === j.id ? 'HIDE' : 'DETAILS'}</button>
                        </td>
                      </tr>
                      {openId === j.id && <tr className="d-detail-row"><td colSpan={5}><JobDetail id={j.id} /></td></tr>}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager pagination={data.pagination} onPage={setPage} />
          </>
        )}
      </Panel>
    </>
  )
}
