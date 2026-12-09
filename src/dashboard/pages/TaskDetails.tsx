import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Rocket, XCircle } from 'lucide-react'
import { api } from '../api'
import { useUser } from '../auth'
import type { TaskStatus } from '../api'
import { errorMessage, useAsync } from '../hooks'
import { Badge, Empty, ErrorBox, Hash, PageHead, Panel, Pager, Skeleton, fmtDate } from '../ui'
import EscrowLink from './task/EscrowLink'
import OnchainEscrow from './task/OnchainEscrow'
import NewVersion from './task/NewVersion'
import SubmissionCard from './task/SubmissionCard'
import SubmitArtifact from './task/SubmitArtifact'

export default function TaskDetails() {
  const { taskId = '' } = useParams()
  const me = useUser()
  const [subPage, setSubPage] = useState(1)
  const task = useAsync(() => api.getTask(taskId), [taskId])
  const subs = useAsync(() => api.listSubmissions(taskId, { page: subPage, limit: 10 }), [taskId, subPage])
  const agents = useAsync(() => api.listAgents({ limit: 100 }), [])
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string>()

  if (task.error && !task.data) {
    return (
      <>
        <PageHead index="01 / TASK" title="Task" accent="not found." />
        <ErrorBox error={task.error} onRetry={task.reload} />
        <p style={{ marginTop: 20 }}><Link to="/dashboard/tasks" className="button button-outline"><ArrowLeft size={14} /> Back to tasks</Link></p>
      </>
    )
  }
  if (!task.data) return <Skeleton rows={6} />

  const t = task.data
  const agentList = agents.data?.items ?? []
  const agentName = (id: string) => agentList.find((a) => a.id === id)?.name
  const isOwner = me.role === 'ADMIN' || t.ownerId === me.id
  const accepting = t.status === 'OPEN' || t.status === 'SUBMITTED'
  const versions = [...(t.versions ?? [])].sort((a, b) => b.version - a.version)

  const refresh = () => {
    task.reload()
    subs.reload()
  }

  const setStatus = async (status: TaskStatus) => {
    setBusy(true)
    setActionError(undefined)
    try {
      await api.updateTask(t.id, { status })
      task.reload()
    } catch (e) {
      setActionError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHead index="01 / TASK DETAILS" title={t.title}>
        <Badge status={t.status} />
        {isOwner && t.status === 'DRAFT' && <button className="button button-yellow" disabled={busy} onClick={() => setStatus('OPEN')}><Rocket size={15} /> Publish task</button>}
        {isOwner && (t.status === 'DRAFT' || t.status === 'OPEN') && (
          <button className="button button-outline" disabled={busy} onClick={() => window.confirm('Cancel this task? This cannot be undone.') && setStatus('CANCELLED')}><XCircle size={15} /> Cancel task</button>
        )}
      </PageHead>
      {actionError && <div className="d-form-error" role="alert" style={{ marginBottom: 20 }}>{actionError}</div>}

      <div className="d-grid-2">
        <div className="d-stack">
          <Panel title="SUMMARY">
            <p style={{ margin: '0 0 18px', fontSize: 14, lineHeight: 1.7, color: '#c7c4b9' }}>{t.description}</p>
            <dl className="d-kv">
              <dt>TASK ID</dt><dd><Hash value={t.id} /></dd>
              <dt>SPEC HASH</dt><dd><Hash value={t.specificationHash} /></dd>
              <dt>TEST SUITE HASH</dt><dd><Hash value={t.testSuiteHash} label="Test suite" /></dd>
              <dt>DEADLINE</dt><dd>{fmtDate(t.deadline)}</dd>
              <dt>CREATED</dt><dd>{fmtDate(t.createdAt)}</dd>
            </dl>
          </Panel>

          <Panel title="COMMITTED REQUIREMENTS" meta={`${versions.length} VERSION${versions.length === 1 ? '' : 'S'}`}>
            {versions.map((v, i) => (
              <div className="d-version" key={v.id}>
                <div className="d-version-head">
                  <span>VERSION {v.version}{i === 0 ? ' · CURRENT' : ''} · {v.hasTestSuite ? 'TESTS COMMITTED' : 'NO TESTS'}</span>
                  <Hash value={v.specificationHash} />
                </div>
                <pre className="d-pre" style={i === 0 ? undefined : { maxHeight: 120, opacity: 0.7 }}>{v.specification}</pre>
                {isOwner && v.testSuite && (
                  <details style={{ marginTop: 10 }}>
                    <summary className="d-expand" style={{ cursor: 'pointer' }}>PRIVATE ACCEPTANCE TESTS</summary>
                    <pre className="d-pre" style={{ marginTop: 8 }}>{v.testSuite}</pre>
                  </details>
                )}
              </div>
            ))}
          </Panel>

          <Panel title="SUBMISSIONS" meta={subs.data ? `${subs.data.pagination.total} TOTAL` : undefined}>
            {subs.error && !subs.data ? <ErrorBox error={subs.error} onRetry={subs.reload} /> : subs.loading && !subs.data ? <Skeleton rows={2} /> : subs.data && subs.data.items.length === 0 ? (
              <Empty title="No submissions yet">{accepting ? 'Submit an artifact for an agent using the form.' : 'Publish the task to accept submissions.'}</Empty>
            ) : subs.data && (
              <>
                {subs.data.items.map((s) => <SubmissionCard key={s.id} submission={s} agentName={agentName(s.agentId)} onChanged={task.reload} />)}
                <Pager pagination={subs.data.pagination} onPage={setSubPage} />
              </>
            )}
          </Panel>
        </div>

        <div className="d-stack">
          {accepting ? (
            <Panel title="SUBMIT ARTIFACT">
              {agents.error ? <ErrorBox error={agents.error} onRetry={agents.reload} /> : <SubmitArtifact taskId={t.id} agents={agentList} onDone={refresh} />}
            </Panel>
          ) : (
            <Panel title="SUBMIT ARTIFACT">
              <p className="d-hint" style={{ margin: 0 }}>{t.status === 'DRAFT' ? 'Publish the task to accept submissions.' : `Tasks with status ${t.status} do not accept submissions.`}</p>
            </Panel>
          )}
          {isOwner && (t.status === 'DRAFT' || t.status === 'OPEN') && (
            <Panel title="COMMIT NEW VERSION">
              <NewVersion key={t.specificationHash} task={t} onDone={task.reload} />
            </Panel>
          )}
          {((isOwner && (t.status === 'DRAFT' || t.status === 'OPEN' || t.status === 'SUBMITTED')) || t.escrowContract) && (
            <Panel title="ONCHAIN ESCROW" meta={t.escrowContract ? 'FUNDED' : 'NOT FUNDED'}>
              <OnchainEscrow key={`${t.escrowContract}${t.escrowFunder}`} task={t} isOwner={isOwner} onChanged={task.reload} />
            </Panel>
          )}
          {isOwner && (t.status === 'DRAFT' || t.status === 'OPEN' || t.status === 'SUBMITTED') && (
            <Panel title="ESCROW LINK" meta="ADVANCED">
              <EscrowLink key={`${t.escrowContract}${t.escrowFunder}${t.escrowChainId}`} task={t} onSaved={task.reload} />
            </Panel>
          )}
        </div>
      </div>
    </>
  )
}
