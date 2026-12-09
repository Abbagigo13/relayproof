
# RelayProof — Deploying on Railway

This puts the database, the API and the evidence issuer on Railway, and keeps the site on Vercel. Everything here is set up from the dashboard in a few minutes. It has not been run on Railway itself: the same Docker image was tested with Docker Compose.

## What Railway can and cannot run

| Part | On Railway? |
|---|---|
| Postgres | Yes (Railway database service) |
| API | Yes (Docker image from `backend/`) |
| Evidence issuer | Yes, but it can only register the evaluator key for now (see below) |
| Verification runner | No. It needs a host with Docker to run submitted code. Run it elsewhere, see `Docs/DEPLOYMENT.md` |

The runner saves its reports and execution logs in the database, so it can run on any machine that can reach the database. The runner machine needs the database address (on Railway, enable the database's public network access or use a private tunnel) and should use its own limited database role: see `Docs/DEPLOYMENT.md`, section 5. Without a runner, verification jobs stay queued and no new ProofPacks are issued. Sign-in, tasks, agents, submissions and viewing ProofPacks all work.

## 1. Create the project

1. In Railway: New Project, Deploy from GitHub repo, choose `Abbagigo13/relayproof`. Railway creates a service from the repo.
2. Add a database: New, Database, PostgreSQL.

## 2. API service

On the service created from the repo:

- Settings, Source, Root Directory: `backend`.
- Settings, Config as code, Config path: `/backend/railway.toml`.
- Variables:

| Variable | Value |
|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (reference the database service, use its name if it is not "Postgres") |
| `FRONTEND_URL` | `https://relayproof-iota.vercel.app` (your exact site address, comma-separated if several) |
| `TRUST_PROXY` | `true` |
| `EVALUATOR_CHAIN_ID` | `56` |
| `ADMIN_WALLETS` | optional, your wallet address |

- Settings, Networking, Generate Domain. Note the address, for example `https://relayproof-api.up.railway.app`.

Deploy. The health check is `/api/health`, and the image applies the database migrations on every start.

## 3. Issuer service

New, GitHub Repo, the same repository again, then:

- Root Directory: `backend`. Config path: `/backend/railway.issuer.toml`.
- Variables: `DATABASE_URL` (same reference as above), `EVALUATOR_CHAIN_ID` = `56`, and `EVALUATOR_PRIVATE_KEY`.
- Do not give this service a public domain.

`EVALUATOR_PRIVATE_KEY` must be the key behind `0xD9aDf34d42A1360E26013107680A186E892e674c`, the evaluator your escrow contract was deployed with. It is in the Arc Studio workspace at `backend/.keys/evaluator.key`. Paste it only into Railway's Variables screen (use the sealed variable option if offered). Never put it in chat or in Git. Only this service gets it, and the API never does.

## 4. Connect the site

In Vercel, Project Settings, Environment Variables, add `VITE_API_URL` = your API address (no trailing slash), then redeploy.

## 5. Check it

- `https://<your api>/api/health` shows `"database":"connected"`.
- `https://<your api>/api/evaluator` lists `0xD9aD…674c` as the active key. This appears after the issuer service has started once.
- On your Vercel site, open Dashboard, press Connect wallet, and sign in.

## Notes

- Railway bills by usage. The database and two small services are the main cost.
- Back up the database from the Railway dashboard before changing the schema.
- Deploys happen on each push to `main`. Migrations are applied on start.
