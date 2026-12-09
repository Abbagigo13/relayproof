
# RelayProof — Deploying the Backend

The frontend is a static site (for example on Vercel). The backend has three parts:

| Part | What it does | Where it runs |
|---|---|---|
| API | Accounts, tasks, agents, submissions, ProofPack lookup | Docker (compose) |
| Evidence issuer | Signs ProofPacks. The only part that holds the evaluator key | Docker (compose) |
| Runner (optional) | Fetches submitted code and runs build and tests in containers | On a host with Docker, ideally a separate throwaway machine |

## 1. What you need

- A Linux server with Docker and Docker Compose, at least 2 GB of RAM. A small VPS is enough for the API and issuer.
- The evaluator private key. The escrow contract at `0xFb430BbC236b2FAcDB11c81d79eE551DFad14AF7` was deployed with the evaluator address `0xD9aDf34d42A1360E26013107680A186E892e674c`, so ProofPack signatures only pay out on chain if the issuer uses the key behind that address. The key is in the Arc Studio workspace at `backend/.keys/evaluator.key`. Copy it directly into the server's `.env`. Never paste it in chat, never commit it.
- Optional: a domain pointing at the server, for HTTPS.

If you would rather use a fresh key, propose it on the contract with `proposeEvaluator` (it takes effect after 2 days and only for tasks funded afterwards).

## 2. Start the API and the issuer

```bash
git clone https://github.com/Abbagigo13/relayproof.git
cd relayproof
cp .env.production.example .env
nano .env        # set POSTGRES_PASSWORD and EVALUATOR_PRIVATE_KEY
docker compose up -d --build
curl http://127.0.0.1:4000/api/health
curl http://127.0.0.1:4000/api/evaluator
```

`/api/evaluator` must show the address `0xD9aD…674c` as the active key.

## 3. HTTPS

Point a domain at the server, set `DOMAIN` in `.env`, then:

```bash
docker compose --profile proxy up -d
```

Caddy gets a certificate automatically and forwards HTTPS to the API. Without a domain you can use a tunnel service instead.

## 4. Connect the frontend

In your Vercel project, add the environment variable `VITE_API_URL` with your API address, for example `https://api.example.com` (no trailing slash), then redeploy. The browser then calls the API directly, so set `FRONTEND_URL` in the server `.env` to your site address (the default is `https://relayproof-iota.vercel.app`) and run `docker compose up -d` again. `FRONTEND_URL` also decides which websites may start a wallet sign-in in production, so it must contain your exact site address (several can be listed, comma-separated).

## 5. The runner (optional, read this first)

The runner clones submitted repositories and runs their install, build and test steps inside containers. Containers share the host's kernel, so this is not safe against hostile code. Run it only on a separate, disposable machine with no secrets on it, never on the machine that holds the evaluator key. Accounts are open: anyone can register and submit a repository, so decide who may submit before you start it.

On the runner machine (Docker and Bun or Node installed, with a network route to the database):

```bash
cd backend
bun install && bunx prisma generate
DATABASE_URL="postgresql://runner:<password>@<database host>:5432/<database>" bun run src/runner/worker.ts
```

The runner saves each report and execution log in the database, so it does not need to share a folder with the API or the issuer. They can all run on different machines.

**Give the runner its own database role.** The runner holds database credentials while it runs untrusted code in containers, so it should be able to do only what it needs. Create the role once (as the database owner) and use its URL above:

```sql
CREATE ROLE runner LOGIN PASSWORD '<a long random password>';
GRANT CONNECT ON DATABASE <database> TO runner;
GRANT USAGE ON SCHEMA public TO runner;
GRANT SELECT ON "Task", "TaskVersion" TO runner;
GRANT SELECT, UPDATE ON "VerificationJob", "Submission" TO runner;
GRANT SELECT, INSERT, UPDATE ON "VerificationResult", "VerificationArtifact" TO runner;
```

With only these grants the runner cannot read accounts, sessions, agent keys or ProofPacks. The full runner test suite passes with this role. Without a runner, verification jobs stay queued and no new ProofPacks are issued.

## 6. Checklist before real use

- `POSTGRES_PASSWORD` is long and random, and the database port is not exposed beyond localhost.
- The evaluator key exists only in the issuer's environment.
- Backups of the Postgres volume exist.
- `ADMIN_WALLETS` lists only wallets you control.
- You have read `Docs/AUTHENTICATION-AND-SECURITY.md` and `Docs/ESCROW.md`.
