import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { api, TASK_STATUSES } from '../api'
import { useAsync } from '../hooks'
import { Badge, Empty, ErrorBox, PageHead, Panel, Pager, Skeleton, fmtDate } from '../ui'

export default function TaskExplorer() {
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState<string>('')
  const { data, error, loading, reload } = useAsync(() => api.listTasks({ page, limit: 15, status: status || undefined }), [page, status])

  const pick = (s: string) => {
    setStatus(s)
    setPage(1)
  }

  return (
    <>
      <PageHead index="01 / TASKS" title="Task" accent="explorer.">
        <Link to="/dashboard/tasks/new" className="button button-yellow"><Plus size={16} /> Create task</Link>
      </PageHead>
      <Panel title="ALL TASKS" meta={data ? `${data.pagination.total} MATCHING` : undefined} flush>
        <div className="d-filters" role="group" aria-label="Filter by status">
          <button className="d-chip" aria-pressed={status === ''} onClick={() => pick('')}>ALL</button>
          {TASK_STATUSES.map((s) => <button key={s} className="d-chip" aria-pressed={status === s} onClick={() => pick(s)}>{s}</button>)}
        </div>
        {error && !data ? <ErrorBox error={error} onRetry={reload} /> : loading && !data ? <Skeleton rows={6} /> : data && data.items.length === 0 ? (
          <Empty
            title={status ? `No ${status} tasks` : 'No tasks yet'}
            action={status ? <button className="button button-outline" onClick={() => pick('')}>Clear filter</button> : <Link to="/dashboard/tasks/new" className="button button-yellow">Create a task</Link>}
          >
            {status ? 'Try a different status filter.' : 'Create a task to commit requirements before an agent submits work.'}
          </Empty>
        ) : data && (
          <>
            <div className="d-table-wrap" style={{ opacity: loading ? 0.6 : 1 }}>
              <table className="d-table">
                <thead><tr><th>TASK</th><th>STATUS</th><th>DEADLINE</th><th>CREATED</th></tr></thead>
                <tbody>
                  {data.items.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <Link className="d-link" to={`/dashboard/tasks/${t.id}`}>{t.title}</Link>
                        <span className="d-sub">{t.description.length > 90 ? `${t.description.slice(0, 90)}…` : t.description}</span>
                      </td>
                      <td><Badge status={t.status} /></td>
                      <td className="d-muted">{fmtDate(t.deadline)}</td>
                      <td className="d-muted">{fmtDate(t.createdAt)}</td>
                    </tr>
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
