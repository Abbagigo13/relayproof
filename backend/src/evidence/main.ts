import { prisma } from "../config/db.js";
import { issuePending, registerSigningKey } from "./issuer.js";
import { loadSigningAccount } from "./keys.js";

// The issuer is a separate process so the signing key is never loaded by the API or the runner.
const say = (msg: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ time: new Date().toISOString(), msg, ...extra }));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => (stopping = true));

async function main() {
  const { account, created } = loadSigningAccount();
  if (created) say("generated a new evaluator key (development only)");
  await registerSigningKey(account.address);
  say("issuer started", { signer: account.address.toLowerCase() });

  while (!stopping) {
    try {
      await issuePending(account, say);
    } catch (error) {
      say("loop error", { error: error instanceof Error ? error.message : String(error) });
    }
    await sleep(3000);
  }
  await prisma.$disconnect();
}

void main();
