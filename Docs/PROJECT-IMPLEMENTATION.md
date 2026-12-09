
# RelayProof — Project Implementation Plan

## 1. Objective

Build RelayProof as a working independent software-verification platform.

Development must proceed in measurable milestones.

## 2. Phase 1: Project Foundation

Status: Initial foundation completed.

- [x] Create frontend project.
- [x] Build public landing page.
- [x] Build initial documentation interface.
- [x] Initialize Git repository.
- [x] Push initial code.
- [x] Create backend workspace.
- [x] Initialize Fastify.
- [x] Add environment configuration.
- [x] Implement API health check.

## 3. Phase 2: Database Foundation

Status: Completed (development uses PostgreSQL in a container).

- [x] Install PostgreSQL.
- [x] Create relayproof database.
- [x] Configure DATABASE_URL.
- [x] Install Prisma.
- [x] Initialize Prisma.
- [x] Create initial database schema.
- [x] Run first migration.
- [x] Test database connection.
- [x] Implement database access module.

## 4. Phase 3: Core API

- [x] Implement task module.
- [x] Implement agent module.
- [x] Implement submission module.
- [x] Implement verification module.
- [x] Add validation.
- [x] Add error handling.
- [x] Add pagination.
- [x] Add authorization.

## 5. Phase 4: Dashboard

- [x] Build dashboard layout.
- [x] Build overview.
- [x] Build Task Explorer.
- [x] Build Create Task.
- [x] Build Task Details.
- [x] Build Verification Runs.
- [ ] Build ProofPack Explorer. (empty state only; no ProofPack API yet)
- [x] Connect frontend to backend.

## 6. Phase 5: Verification Infrastructure

Status: Proof of concept complete for TypeScript and JavaScript Git repositories. Isolation uses unprivileged Docker containers, which is not enough for hostile public traffic (see Docs/ARCHITECTURE.md section 7). Archive submissions cannot be verified yet.

- [x] Design runner protocol.
- [x] Build artifact retrieval.
- [x] Implement artifact hashing.
- [x] Implement isolated execution.
- [x] Implement build execution.
- [x] Implement test execution.
- [x] Capture execution logs.
- [x] Add execution limits.
- [x] Implement job retry behavior.
- [x] Persist results.

## 7. Phase 6: ProofPack

Status: Complete for format 1.0.0 (see Docs/PROOFPACK.md). The signing key is a development key file. Production needs a KMS or HSM and separate OS users or hosts for the issuer.

- [x] Finalize schema.
- [x] Generate JSON evidence.
- [x] Hash report.
- [x] Sign attestation.
- [x] Validate signatures.
- [x] Build public evidence viewer.

## 8. Phase 7: Blockchain

Status: escrow contract written, reviewed and tested (Docs/ESCROW.md). Not deployed. Not independently audited.

- [x] Verify Agent ID requirements. (SPACE ID Agent ID: non-transferable ERC-721, holder check is `balanceOf(address)`)
- [x] Design task registry. (task ids are derived per funder inside the escrow; no separate registry needed)
- [x] Design escrow.
- [x] Implement attestation validation.
- [x] Add replay protection.
- [x] Write contract tests. (183 unit, fuzz and invariant tests plus a TypeScript signer cross-check)
- [ ] Deploy to BNB testnet. (Agent ID exists only on BSC mainnet; deployment is done by the project owner from their own wallet)
- [x] Integrate frontend wallet. (agent wallet linking, fund / accept / cancel / reopen / refund on the task page, and claim on the ProofPack page, all through the user's own browser wallet; tested against the real contract on a local chain)

## 9. Phase 8: End-to-End Testing

- [ ] Create task.
- [ ] Submit artifact.
- [ ] Execute verification.
- [ ] Generate ProofPack.
- [ ] Verify signature.
- [ ] Test failure scenarios.
- [ ] Test settlement.
- [ ] Prepare demonstration.

## 10. Completion Criteria

The MVP is not complete until a user can:

1. Create a task.
2. Submit a supported software artifact.
3. Trigger independent verification.
4. Inspect the actual verification result.
5. Retrieve a valid ProofPack.
6. Verify the ProofPack signature.

Blockchain settlement is an additional milestone and must not be represented as functional until tested.
