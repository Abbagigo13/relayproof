import { useState, type FormEvent } from 'react'
import { api, ApiError, type Task } from '../../api'
import { errorMessage } from '../../hooks'
import { Field } from '../../ui'

// Links a RelayProof task to the funded task in the escrow contract. The values are asserted by the
// task owner. The contract itself decides whether a claim is valid, so a wrong link only makes
// ProofPacks that cannot be claimed.
export default function EscrowLink({ task, onSaved }: { task: Task; onSaved: () => void }) {
  const [chainId, setChainId] = useState(task.escrowChainId ? String(task.escrowChainId) : '')
  const [contract, setContract] = useState(task.escrowContract ?? '')
  const [funder, setFunder] = useState(task.escrowFunder ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [fields, setFields] = useState<Record<string, string>>({})
  const linked = Boolean(task.escrowContract)

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(undefined)
    setFields({})
    try {
      const id = Number(chainId)
      if (!Number.isInteger(id) || id <= 0) {
        setFields({ chainId: 'Enter the numeric chain id.' })
        return
      }
      await api.updateTask(task.id, { escrow: { chainId: id, contract: contract.trim(), funder: funder.trim() } })
      onSaved()
    } catch (err) {
      if (err instanceof ApiError && err.details.length) setFields(Object.fromEntries(err.details.map((d) => [d.path.replace('escrow.', ''), d.message])))
      else setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const unlink = async () => {
    setBusy(true)
    try {
      await api.updateTask(task.id, { escrow: null })
      setChainId('')
      setContract('')
      setFunder('')
      onSaved()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="d-form" onSubmit={save} noValidate>
      <p className="d-hint">
        Link the funded escrow task so new ProofPacks are signed for that contract and the agent&apos;s verified wallet. Fund and link before verification runs. Packs already issued are not changed.
      </p>
      <Field label="CHAIN ID" error={fields.chainId}>
        <input className="d-input d-mono" value={chainId} onChange={(e) => setChainId(e.target.value)} inputMode="numeric" placeholder="numeric chain id" />
      </Field>
      <Field label="ESCROW CONTRACT" error={fields.contract}>
        <input className="d-input d-mono" value={contract} onChange={(e) => setContract(e.target.value)} spellCheck={false} placeholder="0x..." />
      </Field>
      <Field label="FUNDER WALLET" error={fields.funder} hint="The wallet that called createTask. The contract derives the task id from it.">
        <input className="d-input d-mono" value={funder} onChange={(e) => setFunder(e.target.value)} spellCheck={false} placeholder="0x..." />
      </Field>
      {error && <div className="d-form-error" role="alert">{error}</div>}
      <div className="d-form-actions">
        <button className="button button-yellow" disabled={busy || !chainId || !contract || !funder}>{busy ? 'Saving…' : linked ? 'Update link' : 'Save link'}</button>
        {linked && <button type="button" className="button button-outline" disabled={busy} onClick={unlink}>Remove link</button>}
      </div>
    </form>
  )
}
