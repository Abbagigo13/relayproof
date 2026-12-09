import { Link } from 'react-router-dom'
import { ArrowRight, Plus } from 'lucide-react'
import { api } from '../api'
import { useAsync } from '../hooks'
import { Badge, Empty, ErrorBox, PageHead, Panel, Skeleton, timeAgo } from '../ui'

async function loadOverview() {
  const [tasks, openTasks, agents, jobs, queued, recentTasks, recentJobs, packs] = await Promise.all([
    api.listTasks({ limit: 1 }),
    api.listTasks({ limit: 1, status: 'OPEN' }),
    api.listAgents({ limit: 1 }),
    api.listVerifications({ limit: 1 }),
    api.listVerifications({ limit: 1, status: 'QUEUED' }),
    api.listTasks({ limit: 6 }),
    api.listVerifications({ limit: 6 }),
    api.listProofPacks({ limit: 1 }),
  ])
  return {
    counts: {
      tasks: tasks.pagination.total,
      open: openTasks.pagination.total,
      agents: agents.pagination.total,
      jobs: jobs.pagination.total,
      queued: queued.pagination.total,
      packs: packs.pagination.total,
    },
    recentTasks: recentTasks.items,
    recentJobs: recentJobs.items,
  }
}

export default function Overview() {
  const { data, error, loading, reload } = useAsync(loadOverview, [])

  return (
    <>
      <PageHead index="00 / OVERVIEW" title="Delivery," accent="at a glance.">
        <Link to="/dashboard/tasks/new" className="button button-yellow"><Plus size={16} /> Create task</Link>
      </PageHead>

      {error && !data ? <ErrorBox error={error} onRetry={reload} /> : loading && !data ? <Skeleton rows={5} /> : data && (
        <>
          <div className="d-stats">
            <div className="d-stat d-stat-lead"><span>TASKS</span><strong>{data.counts.tasks}</strong><small>{data.counts.open} open for submissions</small></div>
            <div className="d-stat"><span>AGENTS</span><strong>{data.counts.agents}</strong><small>Registered submitters</small></div>
            <div className="d-stat"><span>VERIFICATION JOBS</span><strong>{data.counts.jobs}</strong><small>{data.counts.queued} waiting in queue</small></div>
            <div className="d-stat"><span>PROOFPACKS</span><strong>{data.counts.packs}</strong><small>Signed evidence records</small></div>
          </div>

          {data.counts.queued > 0 && (
            <div className="d-notice d-notice-cyan">
              <strong>Jobs are waiting for the runner</strong>
              Queued verifications are executed by the runner worker. If they do not move, check that the runner process is running. ProofPacks are issued by a separate issuer process.
            </div>
          )}

          <div className="d-grid-2">
            <Panel title="RECENT TASKS" meta={<Link to="/dashboard/tasks">VIEW ALL</Link>} flush>
              {data.recentTasks.length === 0 ? (
                <Empty title="No tasks yet" action={<Link to="/dashboard/tasks/new" className="button button-yellow">Create the first task <ArrowRight size={15} /></Link>}>
                  A task commits the requirements before any agent submits work.
                </Empty>
              ) : (
                <div className="d-table-wrap">
                  <table className="d-table">
                    <thead><tr><th>TASK</th><th>STATUS</th><th>CREATED</th></tr></thead>
                    <tbody>
                      {data.recentTasks.map((t) => (
                        <tr key={t.id}>
                          <td><Link className="d-link" to={`/dashboard/tasks/${t.id}`}>{t.title}</Link></td>
                          <td><Badge status={t.status} /></td>
                          <td className="d-muted">{timeAgo(t.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            <Panel title="RECENT VERIFICATION JOBS" meta={<Link to="/dashboard/verifications">VIEW ALL</Link>} flush>
              {data.recentJobs.length === 0 ? (
                <Empty title="No verification jobs">Request verification from a submission on a task page.</Empty>
              ) : (
                <div className="d-table-wrap">
                  <table className="d-table">
                    <thead><tr><th>JOB</th><th>STATUS</th><th>CREATED</th></tr></thead>
                    <tbody>
                      {data.recentJobs.map((j) => (
                        <tr key={j.id}>
                          <td><code className="d-mono">{j.id.slice(0, 8)}</code><span className="d-sub">attempt {j.attempt}</span></td>
                          <td><Badge status={j.status} /></td>
                          <td className="d-muted">{timeAgo(j.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          </div>
        </>
      )}
    </>
  )
}
