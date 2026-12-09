import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowUpRight, Check, Copy, Download, ShieldAlert, ShieldCheck, X } from 'lucide-react'
import './dashboard.css'
import { api } from './api'
import type { ProofPackDocument, ProofPackVerification } from './api'
import { useAsync } from './hooks'
import { buildShareLink } from '../lib/share'
import ClaimPayment from './escrow/ClaimPayment'
import { Badge, ErrorBox, Hash, Panel, Skeleton, fmtDate } from './ui'

function Verification({ id }: { id: string }) {
  const { data, error, loading, reload } = useAsync<ProofPackVerification>(() => api.verifyProofPack(id), [id])
  if (error) return <ErrorBox error={error} onRetry={reload} />
  if (loading || !data) return <Skeleton rows={3} />
  return (
    <>
      <div className={data.valid ? 'd-notice' : 'd-form-error'} style={{ marginBottom: 16 }} role="status">
        <strong style={{ display: 'flex', alignItems: 'center', gap: 8, color: data.valid ? 'var(--green)' : undefined }}>
          {data.valid ? <ShieldCheck size={16} /> : <ShieldAlert size={16} />}
          {data.valid ? 'Signature and contents verified' : 'Verification failed'}
        </strong>
        {data.valid
          ? `Signed by ${data.signerStatus === 'ACTIVE' ? 'the active' : 'a retired'} RelayProof evaluator key.`
          : 'Do not rely on this pack. At least one check below did not pass.'}
      </div>
      <div className="d-stack" style={{ gap: 0 }}>
        {data.checks.map((c) => (
          <div className="d-job" key={c.id} style={{ padding: '10px 0', borderBottom: '1px solid #1d1d19' }}>
            <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              {c.ok ? <Check size={15} color="var(--green)" /> : <X size={15} color="var(--red)" />}
              {c.label}
            </span>
            {!c.ok && c.detail && <span className="d-field-error">{c.detail}</span>}
          </div>
        ))}
      </div>
      <p className="d-hint" style={{ marginTop: 14 }}>
        This check ran on the RelayProof server. To verify without trusting it, download the JSON and run <code>npm run verify:proofpack</code> from <code>backend/</code>, or check the EIP-712 signature with any library.
      </p>
    </>
  )
}

function Document({ doc }: { doc: ProofPackDocument }) {
  const [link, setLink] = useState<string>()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    let active = true
    buildShareLink(`/proofpack/${doc.id}`).then((l) => active && setLink(l)).catch(() => undefined)
    return () => {
      active = false
    }
  }, [doc.id])

  const copy = async () => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* clipboard unavailable */
    }
  }

  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `proofpack-${doc.id}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const r = doc.result
  const env = doc.report.document.environment
  return (
    <div className="d-stack">
      <div className="d-page-head" style={{ marginBottom: 6 }}>
        <div>
          <div className="d-eyebrow">PROOFPACK / {doc.id.slice(0, 8).toUpperCase()}</div>
          <h1>{r.passed ? 'Checks passed' : 'Checks did not pass'}<span>.</span></h1>
        </div>
        <div className="d-page-actions">
          <Badge status={r.passed ? 'PASSED' : 'FAILED'} />
          <button className="button button-outline" onClick={copy} disabled={!link}>{copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy link'}</button>
          <button className="button button-yellow" onClick={download}><Download size={14} /> Download JSON</button>
        </div>
      </div>

      <Panel title="VERIFICATION"><Verification id={doc.id} /></Panel>

      <Panel title="RESULT">
        <dl className="d-kv">
          <dt>SUMMARY</dt><dd>{r.summary || '—'}</dd>
          <dt>BUILD</dt><dd><Badge status={r.buildStatus} /></dd>
          <dt>TESTS</dt><dd><Badge status={r.testStatus} />{r.tests && <span style={{ marginLeft: 10 }}>{r.tests.passed} of {r.tests.total} passed</span>}</dd>
          <dt>DURATION</dt><dd>{(doc.report.document.durationMs / 1000).toFixed(1)}s</dd>
          <dt>ISSUED</dt><dd>{fmtDate(doc.issuedAt)}</dd>
        </dl>
      </Panel>

      <Panel title="ARTIFACT">
        <dl className="d-kv">
          <dt>REPOSITORY</dt><dd><a className="d-link" href={doc.artifact.repositoryUrl} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>{doc.artifact.repositoryUrl}<ArrowUpRight size={12} /></a></dd>
          <dt>COMMIT</dt><dd><Hash value={doc.artifact.commit} /></dd>
          <dt>TREE HASH</dt><dd><Hash value={doc.artifact.hash} /> <span className="d-muted">{doc.artifact.hashAlgorithm}</span></dd>
          <dt>CONTENTS</dt><dd>{doc.artifact.fileCount} files, {(doc.artifact.totalBytes / 1024).toFixed(0)} KB</dd>
        </dl>
      </Panel>

      <Panel title="COMMITMENTS">
        <dl className="d-kv">
          <dt>TASK VERSION</dt><dd>{doc.commitments.taskVersion}</dd>
          <dt>SPEC HASH</dt><dd><Hash value={doc.commitments.specificationHash} /></dd>
          <dt>TEST SUITE HASH</dt><dd><Hash value={doc.commitments.testSuiteHash} label="Test suite" /></dd>
        </dl>
        <p className="d-hint" style={{ marginBottom: 0 }}>The tests themselves are private. Only their hash is part of the evidence.</p>
      </Panel>

      <Panel title="EXECUTION">
        <dl className="d-kv">
          <dt>RUNNER</dt><dd>{env.runner}</dd>
          <dt>IMAGE</dt><dd>{env.image} <Hash value={env.imageId} /></dd>
          <dt>ENVIRONMENT HASH</dt><dd><Hash value={env.hash} /></dd>
        </dl>
        <div className="d-table-wrap" style={{ marginTop: 12 }}>
          <table className="d-table">
            <thead><tr><th>STEP</th><th>NETWORK</th><th>EXIT</th><th>TIME</th></tr></thead>
            <tbody>
              {doc.report.document.steps.map((s) => (
                <tr key={s.name}>
                  <td><code className="d-mono">{s.command}</code><span className="d-sub">{s.name}</span></td>
                  <td className="d-muted">{s.network}</td>
                  <td className="d-num">{s.timedOut ? 'timeout' : s.exitCode}</td>
                  <td className="d-muted d-num">{(s.durationMs / 1000).toFixed(1)}s</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="ATTESTATION">
        <dl className="d-kv">
          <dt>STANDARD</dt><dd>{doc.attestation.standard}, {doc.attestation.domain.name} v{doc.attestation.domain.version}, chain {doc.attestation.domain.chainId}</dd>
          <dt>SIGNER</dt><dd><Hash value={doc.attestation.signer} /></dd>
          <dt>REPORT HASH</dt><dd><Hash value={doc.report.hash} /></dd>
          <dt>SIGNATURE</dt><dd><Hash value={doc.attestation.signature} /></dd>
        </dl>
      </Panel>

      <Panel title="PAYMENT BINDING" meta={doc.settlement ? 'ESCROW' : 'NONE'}>
        {doc.settlement ? (
          <dl className="d-kv">
            <dt>CHAIN ID</dt><dd>{doc.settlement.chainId}</dd>
            <dt>ESCROW CONTRACT</dt><dd><Hash value={doc.settlement.contract} /></dd>
            <dt>ON-CHAIN TASK ID</dt><dd><Hash value={doc.settlement.onchainTaskId} /></dd>
            <dt>FUNDER</dt><dd><Hash value={doc.settlement.funder} /></dd>
            <dt>AGENT WALLET</dt><dd>{doc.settlement.agent === '0x0000000000000000000000000000000000000000' ? 'None. The agent had no verified wallet, so this pack cannot be claimed.' : <Hash value={doc.settlement.agent} />}</dd>
          </dl>
        ) : (
          <p className="d-hint" style={{ margin: 0 }}>This pack is not bound to an escrow contract, so it cannot release a payment.</p>
        )}
        <ClaimPayment doc={doc} />
      </Panel>

      <Panel title="WHAT THIS DOES NOT PROVE">
        <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 8, fontSize: 13, lineHeight: 1.7, color: '#c7c4b9' }}>
          {doc.limitations.map((l) => <li key={l}>{l}</li>)}
        </ul>
      </Panel>
    </div>
  )
}

export default function ProofPackView() {
  const { proofPackId = '' } = useParams()
  const { data, error, loading, reload } = useAsync(() => api.getProofPack(proofPackId), [proofPackId])

  return (
    <div style={{ minHeight: '100dvh', background: '#0b0b0a' }}>
      <header className="d-top" style={{ position: 'static' }}>
        <Link className="brand" to="/"><span className="brand-mark"><span /></span><span>RELAY<span className="brand-light">PROOF</span></span></Link>
        <span className="d-top-title"><span>PUBLIC EVIDENCE</span></span>
      </header>
      <main className="d-content" style={{ margin: '0 auto' }}>
        {error && !data ? (
          error.message.includes('not found') ? (
            <ErrorBox error={new Error('No ProofPack exists with this id.')} />
          ) : (
            <ErrorBox error={error} onRetry={reload} />
          )
        ) : loading && !data ? <Skeleton rows={6} /> : data && <Document doc={data} />}
      </main>
    </div>
  )
}
