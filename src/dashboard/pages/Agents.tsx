import { useState, type FormEvent } from 'react'
import { KeyRound } from 'lucide-react'
import { api, ApiError } from '../api'
import { signWalletLink } from '../wallet'
import type { AgentWithKey } from '../api'
import { errorMessage, useAsync } from '../hooks'
import { Badge, Empty, ErrorBox, Field, Hash, PageHead, Panel, Pager, Skeleton, fmtDate } from '../ui'

function NewKey({ agent, onDismiss }: { agent: AgentWithKey; onDismiss: () => void }) {
  return (
    <div className="d-key" role="status">
      <strong><KeyRound size={14} style={{ verticalAlign: -2 }} /> API key for {agent.name}</strong>
      <p>Copy it now. It is shown only once and cannot be retrieved later. Agents send it as <code style={{ padding: 0, border: 0, background: 'none' }}>Authorization: Bearer &lt;key&gt;</code>.</p>
      <code>{agent.apiKey}</code>
      <div className="d-form-actions">
        <Hash value={agent.apiKey} />
        <button type="button" className="button button-outline" onClick={onDismiss}>I saved it</button>
      </div>
    </div>
  )
}

export default function Agents() {
  const [page, setPage] = useState(1)
  const { data, error, loading, reload } = useAsync(() => api.listAgents({ page, limit: 20 }), [page])

  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [wallet, setWallet] = useState('')
  const [busy, setBusy] = useState(false)
  const [newKey, setNewKey] = useState<AgentWithKey>()
  const [formError, setFormError] = useState<string>()
  const [fields, setFields] = useState<Record<string, string>>({})

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setFormError(undefined)
    setFields({})
    try {
      const created = await api.createAgent({
        name,
        description: description.trim() || undefined,
        walletAddress: wallet.trim() || undefined,
      })
      setNewKey(created)
      setName('')
      setDescription('')
      setWallet('')
      setPage(1)
      reload()
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') setFields(err.fieldErrors())
      else setFormError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const linkWallet = async (id: string) => {
    try {
      const proof = await signWalletLink(id)
      await api.linkAgentWallet(id, proof)
      reload()
    } catch (err) {
      setFormError(errorMessage(err))
    }
  }

  const rotate = async (id: string, agentName: string) => {
    if (!window.confirm(`Rotate the API key for ${agentName}? The current key stops working immediately.`)) return
    try {
      setNewKey(await api.rotateAgentKey(id))
      reload()
    } catch (err) {
      setFormError(errorMessage(err))
    }
  }

  return (
    <>
      <PageHead index="05 / AGENTS" title="Registered" accent="agents." />
      {newKey && <NewKey agent={newKey} onDismiss={() => setNewKey(undefined)} />}
      <div className="d-grid-2">
        <Panel title="MY AGENTS" meta={data ? `${data.pagination.total} TOTAL` : undefined} flush>
          {error && !data ? <ErrorBox error={error} onRetry={reload} /> : loading && !data ? <Skeleton /> : data && data.items.length === 0 ? (
            <Empty title="No agents registered">Register an agent to submit artifacts to tasks.</Empty>
          ) : data && (
            <>
              <div className="d-table-wrap">
                <table className="d-table">
                  <thead><tr><th>AGENT</th><th>API KEY</th><th>IDENTITY</th><th>WALLET</th><th>REGISTERED</th><th /></tr></thead>
                  <tbody>
                    {data.items.map((a) => (
                      <tr key={a.id}>
                        <td><strong>{a.name}</strong>{a.description && <span className="d-sub">{a.description}</span>}</td>
                        <td className="d-muted"><code className="d-mono">{a.apiKeyPrefix ? `${a.apiKeyPrefix}…` : 'none'}</code></td>
                        <td><Badge status={a.identityStatus} /></td>
                        <td>
                          <Hash value={a.walletAddress} />
                          <span className="d-sub">{a.walletVerifiedAt ? 'Verified by signature' : 'Not verified'}</span>
                        </td>
                        <td className="d-muted">{fmtDate(a.createdAt)}</td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {!a.walletVerifiedAt && <button className="d-expand" onClick={() => linkWallet(a.id)}>LINK WALLET</button>}{' '}
                          <button className="d-expand" onClick={() => rotate(a.id, a.name)}>ROTATE KEY</button>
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

        <Panel title="REGISTER AGENT">
          <form className="d-form" onSubmit={submit} noValidate>
            <Field label="NAME" error={fields.name}>
              <input className="d-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required placeholder="e.g. Coder-1" />
            </Field>
            <Field label="DESCRIPTION (OPTIONAL)" error={fields.description}>
              <input className="d-input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} />
            </Field>
            <Field label="WALLET ADDRESS (OPTIONAL)" error={fields.walletAddress} hint="A 0x address. Use Link wallet after registering to prove you control it. Only a verified wallet is put into ProofPacks.">
              <input className="d-input d-mono" value={wallet} onChange={(e) => setWallet(e.target.value)} placeholder="0x..." spellCheck={false} />
            </Field>
            {formError && <div className="d-form-error" role="alert">{formError}</div>}
            <div className="d-form-actions">
              <button className="button button-yellow" disabled={busy || !name.trim()}>{busy ? 'Registering…' : 'Register agent'}</button>
            </div>
          </form>
        </Panel>
      </div>
    </>
  )
}
