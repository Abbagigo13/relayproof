import { useState, type FormEvent } from 'react'
import { formatUnits, parseUnits, type Address, type Hex } from 'viem'
import { api, type Task } from '../../api'
import { Field } from '../../ui'
import { TASK_STATES } from '../../escrow/abi'
import {
  connect, explain, fundTask, onchainTaskId, parseAddress, readTask, runAction, tokenInfo,
  type OnchainTask, type SimpleAction,
} from '../../escrow/chain'

// Funding and settlement actions for a task. Each transaction is signed in the user's own wallet,
// is simulated first so a rejection shows the contract's reason, and nothing here moves funds on
// the user's behalf.

const defaultDeadline = () => {
  const d = new Date(Date.now() + 7 * 24 * 3600 * 1000)
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
  return d.toISOString().slice(0, 16)
}

const when = (seconds: bigint) => (seconds === 0n ? 'n/a' : new Date(Number(seconds) * 1000).toLocaleString())

export default function OnchainEscrow({ task, isOwner, onChanged }: { task: Task; isOwner: boolean; onChanged: () => void }) {
  const linked = Boolean(task.escrowContract && task.escrowChainId && task.escrowFunder)
  return linked ? <Manage task={task} /> : isOwner ? <Fund task={task} onChanged={onChanged} /> : <p className="d-hint">The task owner has not funded this task onchain yet.</p>
}

function Fund({ task, onChanged }: { task: Task; onChanged: () => void }) {
  const [chainId, setChainId] = useState('')
  const [escrow, setEscrow] = useState('')
  const [reward, setReward] = useState('')
  const [deadline, setDeadline] = useState(defaultDeadline)
  const [hours, setHours] = useState('48')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string>()
  const [error, setError] = useState<string>()
  const [symbol, setSymbol] = useState<string>()

  const noTests = !task.testSuiteHash

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      if (!task.testSuiteHash) throw new Error('Commit acceptance tests first. The escrow requires a test suite hash.')
      const id = Number(chainId)
      if (!Number.isInteger(id) || id <= 0) throw new Error('Enter the numeric chain id.')
      const escrowAddress = parseAddress(escrow, 'The escrow contract')
      const session = await connect(id)
      const info = await tokenInfo(session, escrowAddress)
      setSymbol(info.symbol)
      const rewardUnits = parseUnits(reward.trim(), info.decimals)
      if (rewardUnits <= 0n) throw new Error('The reward must be greater than zero.')
      const deadlineMs = new Date(deadline).getTime()
      const windowHours = Number(hours)
      if (!Number.isFinite(deadlineMs) || !Number.isFinite(windowHours) || windowHours <= 0) throw new Error('Check the deadline and the work window.')
      await fundTask(
        session,
        {
          escrow: escrowAddress,
          taskUuid: task.id,
          specificationHash: task.specificationHash,
          testSuiteHash: task.testSuiteHash,
          reward: rewardUnits,
          deadline: BigInt(Math.floor(deadlineMs / 1000)),
          workWindow: Math.round(windowHours * 3600),
        },
        setStatus,
      )
      setStatus('Saving the escrow link…')
      await api.updateTask(task.id, { escrow: { chainId: id, contract: escrowAddress, funder: session.account } })
      setStatus(undefined)
      onChanged()
    } catch (err) {
      setStatus(undefined)
      setError(explain(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="d-form" onSubmit={submit} noValidate>
      <p className="d-hint">
        Locks the reward in the escrow contract from your own wallet. Only the exact reward is approved, never an unlimited amount. Only wallets that hold an Agent ID can accept the task.
      </p>
      {noTests && <div className="d-form-error" role="alert">This task has no acceptance tests, so it cannot be funded. Commit a version with tests first.</div>}
      <Field label="CHAIN ID"><input className="d-input d-mono" value={chainId} onChange={(e) => setChainId(e.target.value)} inputMode="numeric" placeholder="numeric chain id" /></Field>
      <Field label="ESCROW CONTRACT"><input className="d-input d-mono" value={escrow} onChange={(e) => setEscrow(e.target.value)} spellCheck={false} placeholder="0x..." /></Field>
      <Field label={`REWARD${symbol ? ` (${symbol})` : ''}`} hint="In whole token units, for example 25.50. The token is whatever the escrow contract was deployed with.">
        <input className="d-input d-mono" value={reward} onChange={(e) => setReward(e.target.value)} inputMode="decimal" placeholder="0.00" />
      </Field>
      <Field label="DEADLINE" hint="A passing ProofPack must be claimed before this time, or the reward can be refunded.">
        <input className="d-input" type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
      </Field>
      <Field label="WORK WINDOW (HOURS)" hint="An agent that accepts must deliver within this time, or the task can be reopened. Between 1 hour and 30 days.">
        <input className="d-input d-mono" value={hours} onChange={(e) => setHours(e.target.value)} inputMode="decimal" />
      </Field>
      {status && <p className="d-hint" role="status">{status}</p>}
      {error && <div className="d-form-error" role="alert">{error}</div>}
      <div className="d-form-actions">
        <button className="button button-yellow" disabled={busy || noTests || !chainId || !escrow || !reward}>{busy ? 'Waiting for wallet…' : 'Fund task'}</button>
      </div>
    </form>
  )
}

function Manage({ task }: { task: Task }) {
  const [onchain, setOnchain] = useState<OnchainTask>()
  const [symbol, setSymbol] = useState('')
  const [decimals, setDecimals] = useState(18)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [note, setNote] = useState<string>()

  const chainId = task.escrowChainId as number
  const escrow = task.escrowContract as Address
  const funder = task.escrowFunder as Address

  const load = async () => {
    const session = await connect(chainId)
    const id = await onchainTaskId(session, escrow, funder, task.id)
    const [state, info] = await Promise.all([readTask(session, escrow, id), tokenInfo(session, escrow)])
    setOnchain(state)
    setSymbol(info.symbol)
    setDecimals(info.decimals)
    return { session, id }
  }

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    setNote(undefined)
    try {
      await fn()
    } catch (err) {
      setError(explain(err))
    } finally {
      setBusy(false)
    }
  }

  const act = (name: SimpleAction, done: string) =>
    run(async () => {
      const { session, id } = await load()
      const hash: Hex = await runAction(session, escrow, name, id)
      await load()
      setNote(`${done} Transaction ${hash}`)
    })

  return (
    <div className="d-form">
      <dl className="d-kv">
        <dt>CHAIN</dt><dd className="d-mono">{chainId}</dd>
        <dt>ESCROW</dt><dd className="d-mono d-break">{escrow}</dd>
        <dt>FUNDER</dt><dd className="d-mono d-break">{funder}</dd>
        {onchain && (
          <>
            <dt>STATE</dt><dd>{TASK_STATES[onchain.state] ?? onchain.state}</dd>
            <dt>REWARD</dt><dd className="d-mono">{formatUnits(onchain.reward, decimals)} {symbol}</dd>
            <dt>DEADLINE</dt><dd>{when(onchain.deadline)}</dd>
            <dt>AGENT</dt><dd className="d-mono d-break">{onchain.agent === '0x0000000000000000000000000000000000000000' ? 'none yet' : onchain.agent}</dd>
            <dt>WORK WINDOW ENDS</dt><dd>{onchain.acceptedAt === 0n ? 'n/a' : when(onchain.acceptedAt + BigInt(onchain.workWindow))}</dd>
          </>
        )}
      </dl>
      <div className="d-form-actions" style={{ flexWrap: 'wrap' }}>
        <button className="button button-outline" disabled={busy} onClick={() => run(async () => { await load() })}>{onchain ? 'Refresh state' : 'Read onchain state'}</button>
        <button className="button button-yellow" disabled={busy} onClick={() => act('acceptTask', 'Task accepted.')}>Accept task</button>
        <button className="button button-outline" disabled={busy} onClick={() => act('cancelTask', 'Task cancelled and reward returned.')}>Cancel (funder)</button>
        <button className="button button-outline" disabled={busy} onClick={() => act('releaseTask', 'Task reopened.')}>Reopen idle task</button>
        <button className="button button-outline" disabled={busy} onClick={() => act('refund', 'Reward refunded to the funder.')}>Refund after deadline</button>
      </div>
      <p className="d-hint">
        Accepting needs a wallet that holds an Agent ID. Claiming a payout is done from the agent&apos;s ProofPack page. The contract checks every rule, and a rejected action shows its reason before you sign anything.
      </p>
      {note && <p className="d-hint d-break" role="status">{note}</p>}
      {error && <div className="d-form-error" role="alert">{error}</div>}
    </div>
  )
}
