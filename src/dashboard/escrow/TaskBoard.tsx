import { useCallback, useEffect, useState } from 'react'
import SeedTasks from './SeedTasks'
import { Link, useSearchParams } from 'react-router-dom'
import { Check, Copy, RefreshCw } from 'lucide-react'
import { formatUnits, type Address, type Hex } from 'viem'
import '../dashboard.css'
import { buildShareLink } from '../../lib/share'
import { Badge, Field, Hash } from '../ui'
import { TASK_STATES, taskCreatedEvent } from './abi'
import { connect, explain, parseAddress, readTask, runAction, tokenInfo, type OnchainTask, type Session, type SimpleAction } from './chain'

// A public board of the tasks funded in an escrow contract. It needs no RelayProof account and no backend:
// the chain id and contract come from the page address, tasks are read from the contract's TaskCreated events
// through the visitor's own wallet, and every action is signed in that wallet.

const CHUNK = 5_000n
const MAX_CHUNKS = 200
const DEFAULT_LOOKBACK = 20_000n
const MAX_TASKS = 60

interface Row {
  id: Hex
  task: OnchainTask
}

const ZERO = '0x0000000000000000000000000000000000000000'
const same = (a?: string, b?: string) => Boolean(a && b && a.toLowerCase() === b.toLowerCase())

export default function TaskBoard() {
  const [params, setParams] = useSearchParams()
  const [chain, setChain] = useState(params.get('chain') ?? '')
  const [escrow, setEscrow] = useState(params.get('escrow') ?? '')
  const [from, setFrom] = useState(params.get('from') ?? '')
  const [session, setSession] = useState<Session>()
  const [token, setToken] = useState<{ decimals: number; symbol: string }>()
  const [rows, setRows] = useState<Row[]>()
  const [scan, setScan] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [acting, setActing] = useState<string>()
  const [message, setMessage] = useState<string>()
  const [error, setError] = useState<string>()
  const [link, setLink] = useState<string>()
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!chain || !escrow) return
    const q = new URLSearchParams({ chain, escrow, ...(from ? { from } : {}) })
    buildShareLink(`/board?${q}`).then(setLink, () => setLink(undefined))
  }, [chain, escrow, from])

  const load = useCallback(async () => {
    setBusy(true)
    setError(undefined)
    setMessage(undefined)
    try {
      const chainId = Number(chain)
      if (!Number.isInteger(chainId) || chainId <= 0) throw new Error('Enter the numeric chain id.')
      const address = parseAddress(escrow.trim(), 'The escrow contract')
      setParams({ chain, escrow: address, ...(from ? { from } : {}) }, { replace: true })
      const s = await connect(chainId)
      setSession(s)
      const info = await tokenInfo(s, address)
      setToken({ decimals: info.decimals, symbol: info.symbol })

      const head = await s.publicClient.getBlockNumber()
      let start = from.trim() ? BigInt(from.trim()) : head > DEFAULT_LOOKBACK ? head - DEFAULT_LOOKBACK : 0n
      if (start > head) start = head
      const first = start
      const ids: Hex[] = []
      let chunks = 0
      for (; start <= head && chunks < MAX_CHUNKS; start += CHUNK, chunks++) {
        const end = start + CHUNK - 1n > head ? head : start + CHUNK - 1n
        const logs = await s.publicClient.getLogs({ address, event: taskCreatedEvent, fromBlock: start, toBlock: end })
        for (const log of logs) if (log.args.taskId && !ids.includes(log.args.taskId)) ids.push(log.args.taskId)
      }
      const complete = start > head
      setScan(
        complete
          ? `Scanned blocks ${first} to ${head}. ${ids.length} task${ids.length === 1 ? '' : 's'} found.`
          : `Scanned blocks ${first} to ${start - 1n} of ${head} and stopped. Enter a later start block to see newer tasks.`,
      )
      const newest = ids.slice(-MAX_TASKS).reverse()
      setRows(await Promise.all(newest.map(async (id) => ({ id, task: await readTask(s, address, id) }))))
    } catch (err) {
      setError(explain(err))
    } finally {
      setBusy(false)
    }
  }, [chain, escrow, from, setParams])

  const act = async (row: Row, action: SimpleAction) => {
    if (!session) return
    setActing(`${row.id}${action}`)
    setError(undefined)
    setMessage(undefined)
    try {
      const address = parseAddress(escrow.trim(), 'The escrow contract')
      const hash = await runAction(session, address, action, row.id)
      const task = await readTask(session, address, row.id)
      setRows((current) => current?.map((r) => (r.id === row.id ? { id: r.id, task } : r)))
      setMessage(`Done. Transaction ${hash}`)
    } catch (err) {
      setError(explain(err))
    } finally {
      setActing(undefined)
    }
  }

  const copy = async () => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setError('Copy failed. Select the address and copy it by hand.')
    }
  }

  const money = (v: bigint) => (token ? `${formatUnits(v, token.decimals)} ${token.symbol}` : v.toString())

  return (
    <div className="d-board">
      <div className="d-board-head">
        <Link className="brand" to="/"><span className="brand-mark"><span /></span><span>RELAY<span className="brand-light">PROOF</span></span></Link>
        <span className="d-eyebrow">TASK BOARD</span>
      </div>

      <section className="d-panel" style={{ marginBottom: 24 }}>
        <header className="d-panel-head"><span>ESCROW CONTRACT</span></header>
        <div className="d-panel-body">
          <p className="d-hint" style={{ marginTop: 0 }}>
            Open tasks funded in a RelayProof escrow. Holders of an Agent ID can accept a task here. Nothing is sent until you confirm in your own wallet, and a rejected action shows the contract&apos;s reason.
          </p>
          <form className="d-form" onSubmit={(e) => { e.preventDefault(); void load() }} noValidate>
            <Field label="CHAIN ID"><input className="d-input d-mono" value={chain} onChange={(e) => setChain(e.target.value)} inputMode="numeric" placeholder="numeric chain id" /></Field>
            <Field label="ESCROW CONTRACT"><input className="d-input d-mono" value={escrow} onChange={(e) => setEscrow(e.target.value)} spellCheck={false} placeholder="0x..." /></Field>
            <Field label="START BLOCK (OPTIONAL)" hint="Use the block the contract was deployed in. Left empty, the last 20,000 blocks are scanned.">
              <input className="d-input d-mono" value={from} onChange={(e) => setFrom(e.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder="deployment block" />
            </Field>
            <div className="d-form-actions">
              <button className="button button-yellow" disabled={busy || !chain || !escrow}>{busy ? 'Loading…' : rows ? <><RefreshCw size={14} /> Reload tasks</> : 'Connect wallet and load tasks'}</button>
              {link && <button type="button" className="button button-outline" onClick={copy}>{copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy board link'}</button>}
            </div>
          </form>
          {session && <p className="d-hint" style={{ marginBottom: 0 }}>Connected wallet: <span className="d-mono d-break">{session.account}</span></p>}
          {scan && <p className="d-hint" style={{ marginBottom: 0 }}>{scan}</p>}
          {error && <div className="d-form-error" role="alert" style={{ marginTop: 12 }}>{error}</div>}
          {message && <p className="d-hint d-break" role="status" style={{ marginBottom: 0 }}>{message}</p>}
        </div>
      </section>

      {session && <SeedTasks session={session} escrow={parseAddress(escrow.trim(), 'The escrow contract')} onDone={() => void load()} />}

      {rows && rows.length === 0 && <p className="d-hint">No tasks were found in the scanned blocks.</p>}
      {rows && rows.length > 0 && (
        <div className="d-board-grid">
          {rows.map((row) => {
            const t = row.task
            const state = TASK_STATES[t.state] ?? 'None'
            const isFunder = same(session?.account, t.funder)
            const busyHere = (a: SimpleAction) => acting === `${row.id}${a}`
            return (
              <article className="d-board-card" key={row.id}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Badge status={state.toUpperCase()} />
                  <span className="d-hint">{new Date(Number(t.deadline) * 1000).toLocaleString()}</span>
                </div>
                <h3>{money(t.reward)}</h3>
                <dl className="d-kv">
                  <dt>TASK</dt><dd><Hash value={row.id} /></dd>
                  <dt>FUNDER</dt><dd><Hash value={t.funder} /></dd>
                  <dt>AGENT</dt><dd>{t.agent === ZERO ? 'None yet' : <Hash value={t.agent} />}</dd>
                  <dt>WORK WINDOW</dt><dd>{Math.round(t.workWindow / 3600)} h</dd>
                </dl>
                <div className="d-form-actions">
                  {(state === 'Open' || state === 'Accepted') && (
                    <button className="button button-yellow" disabled={Boolean(acting) || !session} onClick={() => act(row, 'acceptTask')}>
                      {busyHere('acceptTask') ? 'Waiting…' : state === 'Open' ? 'Accept task' : 'Take over'}
                    </button>
                  )}
                  {state === 'Accepted' && <button className="button button-outline" disabled={Boolean(acting) || !session} onClick={() => act(row, 'releaseTask')}>{busyHere('releaseTask') ? 'Waiting…' : 'Reopen'}</button>}
                  {isFunder && (state === 'Open' || state === 'Accepted') && <button className="button button-outline" disabled={Boolean(acting)} onClick={() => act(row, 'cancelTask')}>{busyHere('cancelTask') ? 'Waiting…' : 'Cancel'}</button>}
                  {(state === 'Open' || state === 'Accepted') && <button className="button button-outline" disabled={Boolean(acting) || !session} onClick={() => act(row, 'refund')}>{busyHere('refund') ? 'Waiting…' : 'Refund'}</button>}
                </div>
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
