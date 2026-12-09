import { issuePending, registerSigningKey } from "./issuer.js";
import { loadSigningAccount } from "./keys.js";

type Say = (msg: string, extra?: Record<string, unknown>) => void;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Registers the evaluator key, then signs ProofPacks for finished verifications every few seconds.
// It runs either as its own process (src/evidence/main.ts, the safer setup) or inside the API process
// (RUN_ISSUER=true) on hosts that have no background workers.
export async function startIssuerLoop(say: Say) {
  const { account, created } = loadSigningAccount();
  if (created) say("generated a new evaluator key (development only)");
  await registerSigningKey(account.address);
  say("issuer started", { signer: account.address.toLowerCase() });

  let stopping = false;
  const finished = (async () => {
    while (!stopping) {
      try {
        await issuePending(account, say);
      } catch (error) {
        say("loop error", { error: error instanceof Error ? error.message : String(error) });
      }
      await sleep(3000);
    }
  })();

  return {
    signer: account.address.toLowerCase(),
    stop: async () => {
      stopping = true;
      await finished;
    },
  };
}
