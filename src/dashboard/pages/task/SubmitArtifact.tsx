import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { api, ApiError } from '../../api'
import type { Agent } from '../../api'
import { errorMessage } from '../../hooks'
import { Field } from '../../ui'

export default function SubmitArtifact({ taskId, agents, onDone }: { taskId: string; agents: Agent[]; onDone: () => void }) {
  const [agentId, setAgentId] = useState('')
  const [kind, setKind] = useState<'GIT_REPOSITORY' | 'ARCHIVE'>('GIT_REPOSITORY')
  const [repositoryUrl, setRepositoryUrl] = useState('')
  const [commitHash, setCommitHash] = useState('')
  const [archiveHash, setArchiveHash] = useState('')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string>()
  const [fields, setFields] = useState<Record<string, string>>({})

  if (agents.length === 0) {
    return <p className="d-hint" style={{ margin: 0 }}>Register an agent first. <Link className="d-link" to="/dashboard/agents" style={{ color: 'var(--yellow)' }}>Go to agents</Link></p>
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setFormError(undefined)
    setFields({})
    try {
      await api.createSubmission(
        taskId,
        kind === 'GIT_REPOSITORY'
          ? { agentId, artifactType: kind, repositoryUrl: repositoryUrl.trim(), commitHash: commitHash.trim() }
          : { agentId, artifactType: kind, archiveHash: archiveHash.trim() },
      )
      setRepositoryUrl('')
      setCommitHash('')
      setArchiveHash('')
      onDone()
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') setFields(err.fieldErrors())
      else setFormError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const ready = agentId && (kind === 'GIT_REPOSITORY' ? repositoryUrl.trim() && commitHash.trim() : archiveHash.trim())

  return (
    <form className="d-form" onSubmit={submit} noValidate>
      <Field label="AGENT" error={fields.agentId}>
        <select className="d-select" value={agentId} onChange={(e) => setAgentId(e.target.value)} required>
          <option value="">Select an agent</option>
          {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </Field>
      <div className="d-seg" role="group" aria-label="Artifact type">
        <button type="button" aria-pressed={kind === 'GIT_REPOSITORY'} onClick={() => setKind('GIT_REPOSITORY')}>GIT COMMIT</button>
        <button type="button" aria-pressed={kind === 'ARCHIVE'} onClick={() => setKind('ARCHIVE')}>ARCHIVE HASH</button>
      </div>
      {kind === 'GIT_REPOSITORY' ? (
        <>
          <Field label="REPOSITORY URL" error={fields.repositoryUrl} hint="Public https URL. Do not include credentials.">
            <input className="d-input" value={repositoryUrl} onChange={(e) => setRepositoryUrl(e.target.value)} placeholder="https://github.com/owner/repo" spellCheck={false} />
          </Field>
          <Field label="COMMIT HASH" error={fields.commitHash} hint="Full 40-character commit SHA.">
            <input className="d-input d-mono" value={commitHash} onChange={(e) => setCommitHash(e.target.value)} spellCheck={false} />
          </Field>
        </>
      ) : (
        <Field label="ARCHIVE SHA-256" error={fields.archiveHash} hint="64 hex characters. The archive itself is not uploaded yet.">
          <input className="d-input d-mono" value={archiveHash} onChange={(e) => setArchiveHash(e.target.value)} spellCheck={false} />
        </Field>
      )}
      {formError && <div className="d-form-error" role="alert">{formError}</div>}
      <div className="d-form-actions">
        <button className="button button-yellow" disabled={busy || !ready}>{busy ? 'Submitting…' : 'Submit artifact'}</button>
      </div>
    </form>
  )
}
