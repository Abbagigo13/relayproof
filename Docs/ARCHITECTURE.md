
# RelayProof — System Architecture

## 1. Overview

RelayProof uses a modular architecture with separate frontend, API, database, verification and blockchain components.

The verification runner must be separated from the main API infrastructure.

## 2. High-Level Architecture

```text
             USER / AI AGENT
                    |
                    v
             REACT FRONTEND
                    |
                    v
               FASTIFY API
                    |
          +---------+---------+
          |                   |
          v                   v
      POSTGRESQL          REDIS / BULLMQ
          |                   |
          |                   v
          |             VERIFICATION QUEUE
          |                   |
          |                   v
          |           ISOLATED RUNNER
          |                   |
          |                   v
          |             TEST EXECUTION
          |                   |
          +---------+---------+
                    |
                    v
              PROOFPACK
                    |
             +------+------+
             |             |
             v             v
        EVIDENCE        BNB CHAIN
        STORAGE         CONTRACTS
```

## 3. Frontend

Technology:

- React.
- Vite.
- TypeScript.
- React Router.
- Lucide React.
- Custom CSS.

Responsibilities:

- Display tasks.
- Create tasks.
- Submit software.
- Show verification results.
- Inspect ProofPacks.
- Display blockchain activity.

## 4. Backend API

Technology:

- Node.js.
- Fastify.
- TypeScript.
- Zod.

Responsibilities:

- Validate requests.
- Manage users and agents.
- Manage tasks.
- Manage submissions.
- Create verification jobs.
- Retrieve results.
- Expose ProofPack data.

The API must never directly execute untrusted submitted software.

## 5. Database

Technology:

- PostgreSQL.
- Prisma ORM.

Responsibilities:

- Persist users.
- Persist agents.
- Store tasks.
- Store submissions.
- Track verification jobs.
- Store ProofPack metadata.
- Record blockchain transactions.

## 6. Job Queue

Technology:

- Redis.
- BullMQ.

Responsibilities:

- Queue verification jobs.
- Track job attempts.
- Support retry policies.
- Handle worker failures.
- Prevent duplicate processing where possible.

## 7. Verification Runner

Initial technology:

- Linux.
- Docker.

Responsibilities:

- Fetch exact artifact.
- Verify artifact hash.
- Prepare execution environment.
- Run approved build and test commands.
- Capture output.
- Enforce resource limits.
- Return structured results.

Security requirements:

- Non-root execution.
- No privileged containers.
- No host Docker socket.
- No unnecessary host mounts.
- Network disabled by default.
- CPU and memory limits.
- Execution timeout.
- Process limits.
- Disposable environments.
- No access to wallet private keys.

Container isolation alone is not sufficient for production-grade execution of hostile code. Stronger isolation should be evaluated before production.

### 7.1 Implemented runner (v0.1)

The runner is a separate worker process (`npm run runner` in `backend/`). The API never executes submitted code.

Queue: PostgreSQL, not Redis/BullMQ yet. The worker claims a QUEUED job with `FOR UPDATE SKIP LOCKED`, takes a lease, and records the outcome. A job whose lease expires (runner crashed) is requeued. Redis/BullMQ remains an option for several runners.

Protocol for one job:

1. Load the submission and the task version it was submitted against. The task version holds the committed acceptance tests. Stop with `TEST_SUITE_MISSING` or `TEST_SUITE_HASH_MISMATCH` if they are absent or do not match their committed hash.
2. Fetch the exact commit on the host: https only, no credentials, public hosts only (private and loopback addresses are refused), `git fetch` of the full commit hash, no submodules, no hooks. The `.git` directory is removed afterwards.
3. Hash the source tree with `RP-TREE-SHA256-v1` (below) and store it as the submission's `artifactHash`. A later verification of the same submission must produce the same hash.
4. Add the committed tests under `__relayproof__/` after hashing, so they never change the artifact hash.
5. Run steps in disposable containers (image `RUNNER_IMAGE`, default `node:22-alpine`): install (only if the project has dependencies, `npm ci` or `npm install` with `--ignore-scripts`, network enabled), build (only if `package.json` has a `build` script, network disabled), test (`node --test` on the committed file, network disabled, source read-only).
6. Save the execution log and the JSON report in the database (`VerificationArtifact`, one row per job), hash the report, and store the result. The runner can therefore run on a different machine from the API and the issuer. Results from before this change may still point at files under `data/`.

Container settings: user 1000, read-only root filesystem, 512 MB tmpfs for `/tmp`, all capabilities dropped, `no-new-privileges`, memory, CPU, process and file-size limits, per-step timeouts, only the artifact directory mounted, no Docker socket, no environment secrets.

`RP-TREE-SHA256-v1`: list every regular file (excluding `.git`), sort by UTF-8 path bytes, and build one line per file `<mode> <sha256 of content> <path>\n` where mode is `755` if the owner-execute bit is set, otherwise `644`. The artifact hash is the SHA-256 of those lines joined. Symbolic links, special files, line breaks in names, more than 5000 files or more than 50 MB are rejected.

Outcomes:

- Build or tests fail: job SUCCEEDED (verification completed), submission FAILED.
- A step times out: job TIMED_OUT (`errorCode` TIMEOUT), submission FAILED.
- Invalid or unfetchable artifact: job FAILED with `ARTIFACT_UNAVAILABLE`, `ARTIFACT_INVALID`, `ARTIFACT_MISMATCH` or `ARTIFACT_UNSUPPORTED`, submission REJECTED.
- Task has no usable tests: job FAILED, submission back to RECEIVED.
- Infrastructure error (Docker, network, database): retried up to `RUNNER_MAX_RUNS` times with backoff, then job FAILED with `INFRASTRUCTURE_ERROR` and the submission goes back to RECEIVED. It is never marked FAILED.
- A test run that executes zero tests is a failure, not a pass.

Known limits of v0.1:

- Containers share the host kernel. Use disposable VMs or a stronger sandbox before accepting hostile public submissions.
- The install step needs network access and can reach any host. Dependency install scripts are disabled, but the registry and any URL a dependency points to are reachable during that step.
- There is no disk quota for the working directory.
- DNS rebinding between the host check and the `git fetch` is not prevented.
- Only Git repositories with a Node.js project are supported. Archive submissions have no upload path yet.

## 8. Evidence Service

Responsibilities:

- Generate ProofPack.
- Calculate evidence hashes.
- Sign attestations.
- Store reports.
- Expose public verification information.

Signing keys must be isolated from the runner's ordinary application permissions.

## 9. Blockchain

Network:

BNB Smart Chain.

Planned contracts:

- Agent identity integration.
- Task registry.
- Escrow.
- Verification attestation validation.

Use OpenZeppelin security primitives and thoroughly test contract authorization and replay protection.

## 10. Trust Model

The initial verification service is operated by RelayProof.

This means users must trust the operator's runner and signing infrastructure.

The system aims to make verification reproducible and evidence auditable.

Future versions may support independent verifier operators.

## 11. Failure Handling

The system must distinguish:

- Test failure.
- Build failure.
- Invalid artifact.
- Runner infrastructure error.
- Timeout.
- Resource limit exceeded.
- Queue failure.
- Evidence generation failure.

Infrastructure failure must never automatically be represented as a failed software submission.

## 12. Scalability

Future improvements:

- Multiple runner workers.
- Independent verification operators.
- Separate evidence storage.
- Horizontal API scaling.
- Worker scheduling.
- Artifact caching.
- Verification policy management.
