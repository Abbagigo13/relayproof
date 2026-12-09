
# RelayProof — Deploying on Render (free) with Supabase

The API runs on a Render free web service, the database on a Supabase free project, and the site stays on Vercel. Nothing here has been run on Render or Supabase themselves. The same Docker image was tested with Docker Compose, and the in-process issuer and the database policy script were tested locally.

## What the free plans mean

- A Render free web service goes to sleep after a period with no requests. The first request after that takes about a minute. The site's API calls will be slow or time out once, then work.
- Render's free plan has no background workers. So the ProofPack issuer runs inside the API process (`RUN_ISSUER=true`). This puts the evaluator key in the API's environment. It is the trade-off for free hosting. With a paid plan, run the issuer as its own worker and remove `RUN_ISSUER`.
- Packs are only signed while the API is awake.
- A free Supabase project pauses after a week without activity and has a small storage limit. Resume it from the dashboard.
- Request limits for sign-in are kept in memory and reset when the service restarts.
- The verification runner cannot run on either service. See section 7.

## 1. Supabase

1. Create a project. Choose a database password made only of letters and digits, so it needs no special encoding in the connection address.
2. Open the project's Connect page, choose **Session pooler**, and copy the connection string. It looks like:

   `postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres`

3. Add `?sslmode=require&connection_limit=5` to the end. That is your `DATABASE_URL`.

Use the session pooler on port 5432, not the transaction pooler on 6543: database migrations need a session connection, and the direct connection address does not work from hosts without IPv6.

## 2. Render

1. In Render: New, **Blueprint**, choose `Abbagigo13/relayproof`. It reads `render.yaml`.
2. Fill in the values it asks for:

| Variable | Value |
|---|---|
| `DATABASE_URL` | The Supabase address from section 1 |
| `EVALUATOR_PRIVATE_KEY` | The key behind `0xD9aDf34d42A1360E26013107680A186E892e674c` (the evaluator your escrow contract was deployed with). It is in the Arc Studio workspace at `backend/.keys/evaluator.key`. Paste it only into Render's screen, never in chat or Git |
| `ADMIN_WALLETS` | Optional, your wallet address |

`FRONTEND_URL`, `TRUST_PROXY`, `EVALUATOR_CHAIN_ID` and `RUN_ISSUER` are already set in the blueprint. Change `FRONTEND_URL` if your site address is different.

3. Deploy. The first start applies the database migrations. Note the service address, for example `https://relayproof-api.onrender.com`.

## 3. Lock down the Supabase tables

Supabase also exposes every table through its own REST API. RelayProof does not use it, so switch on row security. In the Supabase SQL editor, run the contents of `deploy/supabase-hardening.sql` once after the first deploy. Run it again after any update that adds a table.

## 4. Connect the site

In Vercel, add `VITE_API_URL` = your Render address (no trailing slash), then redeploy.

## 5. Check it

- `https://<your api>/api/health` shows `"database":"connected"`.
- `https://<your api>/api/evaluator` lists `0xD9aD…674c` as active.
- On your Vercel site, open Dashboard and press Connect wallet.

## 6. Cold starts

You can accept the first slow request, or ping `/api/health` every 10 minutes from a free monitoring service to keep the service awake. Check Render's current free plan terms before relying on that.

## 7. The verification runner

Run it on a separate machine with Docker, as described in `Docs/DEPLOYMENT.md` section 5. Point its `DATABASE_URL` at the same Supabase session pooler address. If you give it a limited database role, create the role in the Supabase SQL editor and sign in with the username `runner.<project-ref>` (Supabase's pooler needs the project reference after the role name). With row security on, also run the commented `runner_access` policy block at the end of `deploy/supabase-hardening.sql`.

Without a runner, verification jobs stay queued and no new ProofPacks are issued. Sign-in, tasks, agents, submissions and viewing ProofPacks work.
