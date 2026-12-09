import { useState } from 'react'
import { parseUnits } from 'viem'
import type { Address } from 'viem'
import { Field } from '../ui'
import { approveExact, explain, fundTask, sha256Hex, tokenInfo, type Session } from './chain'

// Funds several small open tasks so Agent ID holders have something to accept. These tasks have no
// RelayProof verification behind them: the funder gets the reward back after the deadline (or by
// cancelling while a task is open). Only the exact total is approved, never an unlimited amount.
export default function SeedTasks({ session, escrow, onDone }: { session: Session; escrow: Address; onDone: () => void }) {
  const [count, setCount] = useState('10')
  const [reward, setReward] = useState('0.1')
  const [days, setDays] = useState('7')
  const [hours, setHours] = useState('24')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<string>()
  const [error, setError] = useState<string>()

  const run = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const n = Number(count)
      const d = Number(days)
      const h = Number(hours)
      if (!Number.isInteger(n) || n < 1 || n > 40) throw new Error('Enter between 1 and 40 tasks.')
      if (!(d >= 1 && d <= 365)) throw new Error('The deadline must be between 1 and 365 days.')
      if (!(h >= 1 && h <= 720)) throw new Error('The work window must be between 1 and 720 hours.')
      const { decimals, symbol } = await tokenInfo(session, escrow)
      const each = parseUnits(reward.trim(), decimals)
      if (each <= 0n) throw new Error('Enter a reward above zero.')
      setProgress(`Approve exactly ${n} x ${reward} ${symbol} in your wallet…`)
      await approveExact(session, escrow, each * BigInt(n))
      const deadline = BigInt(Math.floor(Date.now() / 1000) + Math.round(d * 86400))
      for (let i = 1; i <= n; i++) {
        setProgress(`Creating task ${i} of ${n}. Confirm in your wallet…`)
        const taskUuid = crypto.randomUUID()
        await fundTask(
          session,
          {
            escrow,
            taskUuid,
            specificationHash: await sha256Hex(`RelayProof open task ${taskUuid}`),
            testSuiteHash: await sha256Hex(`RelayProof open task tests ${taskUuid}`),
            reward: each,
            deadline,
            workWindow: Math.round(h * 3600),
          },
          () => {},
        )
      }
      setProgress(`Created ${n} open tasks.`)
      onDone()
    } catch (err) {
      setError(explain(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <details className="d-panel" style={{ marginBottom: 24 }}>
      <summary className="d-panel-head" style={{ cursor: 'pointer' }}><span>FUND OPEN TASKS</span><span className="d-panel-meta">FOR FUNDERS</span></summary>
      <div className="d-panel-body d-form">
        <p className="d-hint" style={{ margin: 0 }}>
          Creates small open tasks that Agent ID holders can accept. They have no verification attached: you get each reward back by cancelling an open task or after the deadline. Each task is one wallet confirmation, plus one approval for the exact total.
        </p>
        <Field label="NUMBER OF TASKS"><input className="d-input d-mono" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, ''))} inputMode="numeric" /></Field>
        <Field label="REWARD PER TASK (TOKEN UNITS)"><input className="d-input d-mono" value={reward} onChange={(e) => setReward(e.target.value)} inputMode="decimal" /></Field>
        <Field label="DEADLINE (DAYS)"><input className="d-input d-mono" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))} inputMode="numeric" /></Field>
        <Field label="WORK WINDOW (HOURS)" hint="An agent that has not delivered by then can be replaced."><input className="d-input d-mono" value={hours} onChange={(e) => setHours(e.target.value.replace(/\D/g, ''))} inputMode="numeric" /></Field>
        {progress && <p className="d-hint d-break" role="status" style={{ margin: 0 }}>{progress}</p>}
        {error && <div className="d-form-error" role="alert">{error}</div>}
        <div className="d-form-actions"><button type="button" className="button button-yellow" disabled={busy} onClick={run}>{busy ? 'Working…' : 'Fund tasks'}</button></div>
      </div>
    </details>
  )
}
