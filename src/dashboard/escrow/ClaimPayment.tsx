import { useState } from 'react'
import type { Hex } from 'viem'
import type { ProofPackDocument } from '../api'
import { claim, connect, explain, parseAddress, type AttestationMessage } from './chain'

const ZERO = '0x0000000000000000000000000000000000000000'

// Lets the agent's wallet submit this pack's signed attestation to the escrow contract. The contract
// decides: it must be the accepted agent, inside the work window and the deadline, with a passing pack.
export default function ClaimPayment({ doc }: { doc: ProofPackDocument }) {
  const [busy, setBusy] = useState(false)
  const [hash, setHash] = useState<string>()
  const [error, setError] = useState<string>()
  const s = doc.settlement
  if (!s) return null
  if (s.agent === ZERO) return null
  if (!doc.result.passed) return <p className="d-hint">This pack records a failed result, so it cannot release a payment.</p>

  const submit = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const session = await connect(s.chainId)
      const message = doc.attestation.message as unknown as AttestationMessage
      const tx = await claim(session, parseAddress(s.contract, 'The escrow contract'), message, doc.attestation.signature as Hex)
      setHash(tx)
    } catch (err) {
      setError(explain(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="d-form" style={{ marginTop: 16 }}>
      <p className="d-hint">
        Connect the agent wallet shown above and submit this pack to the escrow contract. The payout goes to that wallet. Nothing is sent until you confirm in your wallet, and a rejected claim shows the contract&apos;s reason.
      </p>
      {hash && <p className="d-hint d-break" role="status">Payment claimed. Transaction {hash}</p>}
      {error && <div className="d-form-error" role="alert">{error}</div>}
      <div className="d-form-actions">
        <button className="button button-yellow" onClick={submit} disabled={busy || Boolean(hash)}>{busy ? 'Waiting for wallet…' : 'Claim payment'}</button>
      </div>
    </div>
  )
}
