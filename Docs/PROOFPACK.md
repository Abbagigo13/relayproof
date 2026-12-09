
# RelayProof — ProofPack Format 1.1.0

A ProofPack is a signed JSON record of one completed verification. It is issued for every verification that produced a runner report, whether the checks passed or failed.

## 1. Document

| Field | Meaning |
| --- | --- |
| `schemaVersion` | `1.0.0` |
| `id` | UUID of the pack |
| `issuedAt` | ISO time the pack was signed |
| `taskId`, `submissionId` | Identifiers of the task and submission |
| `artifact` | Repository URL, full commit hash, tree hash (`RP-TREE-SHA256-v1`), file count, size |
| `commitments` | Task version, specification hash, test suite hash (null if none) |
| `settlement` | `null`, or the escrow chain id, contract, funder, on-chain task id and the agent's verified wallet. Present only when the task owner linked a funded escrow task |
| `result` | `passed`, build and test status, test counts, summary, timeout flag |
| `report` | `hash` and the full runner `document` (steps, environment, durations) |
| `attestation` | EIP-712 domain, signed message, signer address, signature |
| `limitations` | Plain-language statements of what the pack does not prove |

The pack never contains source code, the acceptance tests, execution logs, secrets or user identities.

## 2. Hashes

- Report hash: SHA-256 of the runner report serialized as stable JSON (keys sorted at every level, no whitespace). The same report must always give the same hash.
- Artifact hash: `RP-TREE-SHA256-v1`, defined in Docs/ARCHITECTURE.md section 7.1.
- Specification hash: SHA-256 of the task requirements text. Test suite hash: SHA-256 of the test file text.

## 3. Attestation

The evaluator signs EIP-712 typed data. Domain: `{ name: "RelayProof", version: "1", chainId }`, plus `verifyingContract` when the pack is bound to an escrow contract. Primary type `Attestation`:

```text
bytes32 proofPackId      // the pack UUID, left-padded to 32 bytes
bytes32 taskId           // escrow task id (see below), or the task UUID padded to 32 bytes when unlinked
address agent            // the agent's verified wallet, or the zero address
bytes32 artifactHash     // 0x + SHA-256
bytes32 specificationHash
bytes32 testSuiteHash    // zero bytes32 when the task has no committed tests
bytes32 reportHash
bool    passed
uint64  issuedAt         // unix seconds
```

The field order matches `ATTESTATION_TYPEHASH` in `contracts/RelayProofEscrow.sol` exactly.

For a linked task, `taskId = keccak256(abi.encode(funder, taskUuidPaddedTo32Bytes))`, the domain `chainId` and `verifyingContract` are the escrow's, and `agent` is the wallet the agent proved it controls by signing a message in the dashboard. A pack whose agent has no verified wallet has the zero address and cannot be claimed.

`passed` is true only when the build did not fail or error, the tests passed, and nothing timed out.

For unlinked packs the `chainId` comes from `EVALUATOR_CHAIN_ID` (default 97, a placeholder). It is part of the signed data. Linked packs use the chain id of the linked escrow.

## 4. Verifying

A verifier must check, using only the document:

1. `schemaVersion` is supported.
2. SHA-256 of the stable JSON of `report.document` equals `report.hash` and the signed `reportHash`.
3. Every signed value matches the report and the pack summary (artifact hash, commit, specification and test suite hashes, pack id, issue time, task and submission ids, `passed`, test counts), and the signed task id, agent, contract and chain id match `settlement` (or are the unlinked defaults).
4. The EIP-712 signature recovers to `attestation.signer`.

Then decide whether the signer is a key you trust. The server publishes its keys at `GET /api/evaluator`. Confirm the address through a second channel for anything important.

Tools: `GET /api/proofpacks/:id/verify` (server check, also confirms the signer is registered), and `npm run verify:proofpack -- <file or url> [--trusted 0xSigner]` in `backend/` (offline).

## 5. Keys

The signing key is read from a file (`EVALUATOR_KEY_FILE`, default `backend/.keys/evaluator.key`) by the issuer process only. The runner and the API never load it. In development the issuer creates the key on first start. In production it refuses to create one, and the key should live in a KMS or HSM. The issuer registers the active signer address; starting it with a new key retires the old one. Packs signed by a retired key still verify and are reported as retired.

## 6. Status and limits

- Implemented and tested: issuing, signing, server and offline verification, tamper detection, public viewer.
- The issuer refuses to sign a report whose file no longer matches the hash the runner recorded.
- A valid signature proves the evaluator key signed the record. It does not prove the runner behaved honestly (see the trust model in Docs/ARCHITECTURE.md).
- The runner and issuer currently run as the same operating system user in development. Separate users or hosts are needed for real key isolation.
- ProofPacks are readable by anyone who has the id. Ids are random UUIDs, and there is no public listing.
- On-chain verification is implemented in `contracts/RelayProofEscrow.sol` (see Docs/ESCROW.md) and cross-checked against this signer in a test. It is not deployed.
- Wallet linking supports externally owned accounts only. Smart-contract wallets (ERC-1271) are not supported yet.
