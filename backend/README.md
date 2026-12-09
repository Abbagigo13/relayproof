# RelayProof Backend

Fastify + TypeScript + Prisma (PostgreSQL).

## Setup

```bash
cp .env.example .env   # set DATABASE_URL
npm install
npm run db:migrate
npm run dev
```

API runs on http://localhost:4000. See ../Docs/API.md for endpoints.

## Scripts

- `dev`, `build`, `start`, `typecheck`
- `db:generate`, `db:migrate`, `db:deploy`, `db:studio`

## Environment

`NODE_ENV`, `PORT`, `HOST`, `FRONTEND_URL`, `DATABASE_URL`, and optional `ADMIN_WALLETS` (comma-separated wallet addresses that become admins when they sign in). See `.env.example`.

## Authentication

All endpoints except health and the two sign-in calls need a Bearer token. See ../Docs/API.md.

## Verification runner

The API never runs submitted code. A separate worker does, in disposable Docker containers.

Requirements: Docker, git, and Postgres. Then:

```bash
npm run runner        # start the worker (keeps polling for queued jobs)
npm run test:runner   # end-to-end runner checks (needs Docker; uses local fixtures)
```

Optional environment variables: `RUNNER_IMAGE`, `RUNNER_WORK_DIR`, `RUNNER_MEMORY_MB`, `RUNNER_CPUS`, `RUNNER_PIDS_LIMIT`, `RUNNER_INSTALL_TIMEOUT_SEC`, `RUNNER_BUILD_TIMEOUT_SEC`, `RUNNER_TEST_TIMEOUT_SEC`, `RUNNER_MAX_RUNS`, `RUNNER_RETRY_BACKOFF_SEC`, `RUNNER_POLL_MS`. `RUNNER_ALLOW_LOCAL_REPOS=true` allows `file://` repositories for the test script and is ignored when `NODE_ENV=production`.

Reports and execution logs are saved in the database (`VerificationArtifact`), so the runner can run on a different machine. See ../Docs/ARCHITECTURE.md section 7.1 for the protocol and its limits.

## ProofPacks

A separate issuer process signs verification reports into ProofPacks. It is the only process that reads the signing key.

```bash
npm run issuer                                   # sign finished verifications (creates a dev key on first start)
npm run test:evidence                            # issuing, verification and tamper tests
npm run verify:proofpack -- pack.json --trusted 0xSigner   # offline verification
```

Optional environment variables: `EVALUATOR_KEY_FILE` (default `.keys/evaluator.key`, git-ignored; never auto-created when `NODE_ENV=production`), `EVALUATOR_CHAIN_ID` (default 97, part of the signed data). See ../Docs/PROOFPACK.md.

`npm run test:crosscheck` regenerates `contracts/test/RelayProofEscrow.CrossCheck.t.sol`, which proves the issuer's signature is accepted by the escrow contract. Run `forge test` afterwards.

`npm run test:onchain` runs the dashboard's wallet code against the real escrow contract on a local anvil chain (needs Foundry installed).

`npm run test:auth` checks wallet sign-in against the real app and database (replay, wrong wallet, expiry, admin wallets, rate limit).
