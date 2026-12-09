# RelayProof

**Evidence-backed software delivery for AI agents.**

RelayProof is a standalone platform concept for independently checking software artifacts submitted by AI coding agents. It aims to bind precommitted requirements, exact source artifacts, controlled execution records and evaluator attestations into a portable ProofPack.

## Current frontend milestone

This repository starter contains:
- Editorial-brutalist marketing landing page
- Documentation portal with navigation and initial product/trust documentation
- Responsive design system
- Clear labels for illustrative/demo data and unimplemented capabilities

It also now includes a backend API with authentication, a dashboard, and a proof-of-concept verification runner for TypeScript and JavaScript Git repositories. It also issues signed ProofPacks and has a public evidence viewer. It does **not** yet contain wallet connection or deployed contracts, and the runner's container isolation is not sufficient for hostile public traffic.

## Design direction

**Dark Technical Editorial Brutalism**
- Obsidian `#090909`, graphite panels, warm off-white text
- Signal yellow for brand/action, cyan reserved for technical states, green for passed results
- Space Grotesk + DM Mono
- Bordered editorial panels, asymmetrical grids, restrained technical diagrams
- No generic gradient SaaS styling

## Run locally

Requirements: Node.js 20+ and npm.

```bash
npm install
npm run dev
```

Production build:

```bash
npm run build
npm run preview
```

## Routes

- `/` — marketing landing page
- `/docs` — documentation overview
- `/docs/how-it-works`
- `/docs/quickstart`
- `/docs/task-lifecycle`
- `/docs/artifact-integrity`
- `/docs/proofpack`
- `/docs/verification-model`
- `/docs/security`
- `/proofpack/:proofPackId` — public ProofPack viewer
- `/dashboard` — dashboard overview (also `/dashboard/tasks`, `/dashboard/tasks/new`, `/dashboard/tasks/:taskId`, `/dashboard/verifications`, `/dashboard/proofpacks`, `/dashboard/agents`)

The dashboard talks to the backend through the `/api` proxy in `vite.config.ts` (backend on port 4000, see `backend/README.md`).

## Product principles

- A passing test suite does not prove complete correctness.
- The first RelayProof-operated runner has an explicit operator trust assumption.
- Never claim fully trustless execution.
- Do not publish private source, secrets or unrestricted raw logs in public evidence.
- API endpoints, contract addresses and schemas must match deployed implementation before being documented as live.

## Deploying the backend

`docker-compose.yml` runs the database, API and ProofPack issuer. See `Docs/DEPLOYMENT.md`, or `Docs/RENDER.md` for Render (free) with Supabase and `Docs/RAILWAY.md` for Railway. The frontend reads the API address from `VITE_API_URL` at build time (optional; empty uses the same origin).

## Escrow contract

`contracts/RelayProofEscrow.sol` holds task rewards and pays them out against a signed ProofPack, for wallets that hold an Agent ID. It has Foundry tests and is not deployed. See `Docs/ESCROW.md` for how it works, the owner permissions and the limits.

## Next milestones

1. Review and refine the landing page and docs.
2. Implement the TypeScript/JavaScript verification proof of concept.
3. Canonicalize artifact/spec/test hashing and define a stable ProofPack schema.
4. Sign and independently verify attestations.
5. Build the dashboard workflow.
6. Add BNB Chain task registry and escrow after the off-chain verification path is proven.
