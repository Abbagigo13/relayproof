// Independent ProofPack verifier. It trusts nothing from the RelayProof server except the document you give it.
//
//   bun run scripts/verify-proofpack.ts <proofpack.json | https://host/api/proofpacks/<id>> [--trusted 0xSignerAddress]
//
// Without --trusted it can only tell you WHO signed. You must decide whether that address is a RelayProof
// evaluator key you trust (compare it with the address published by the operator, ideally on a second channel).
import { readFile } from "node:fs/promises";
import { verifyProofPack, type ProofPackDocument } from "../src/evidence/proofpack.js";

const args = process.argv.slice(2);
const source = args.find((a) => !a.startsWith("--"));
const trustedIndex = args.indexOf("--trusted");
const trusted = trustedIndex >= 0 ? args[trustedIndex + 1]?.toLowerCase() : undefined;

if (!source) {
  console.error("Usage: verify-proofpack <file | url> [--trusted 0xSigner]");
  process.exit(2);
}

async function load(): Promise<ProofPackDocument> {
  const body = /^https?:\/\//i.test(source!)
    ? await fetch(source!).then((res) => {
        if (!res.ok) throw new Error(`Download failed (${res.status})`);
        return res.json();
      })
    : JSON.parse(await readFile(source!, "utf8"));
  // Accept both the bare document and the API response wrapper.
  return (body && typeof body === "object" && "success" in body ? body.data : body) as ProofPackDocument;
}

const doc = await load();
const outcome = await verifyProofPack(doc);
for (const c of outcome.checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.label}${c.detail && !c.ok ? `  (${c.detail})` : ""}`);

let trustOk = true;
if (trusted) {
  trustOk = outcome.signer === trusted;
  console.log(`${trustOk ? "PASS" : "FAIL"}  Signer is the trusted address ${trusted}`);
} else {
  console.log(`NOTE  Signed by ${outcome.signer ?? "unknown"}. Confirm this is a RelayProof evaluator key you trust.`);
}
console.log(`\nResult in the pack: ${doc.result?.passed ? "PASSED" : "FAILED"}  (${doc.result?.summary ?? ""})`);
console.log(outcome.valid && trustOk ? "ProofPack is internally consistent and correctly signed." : "ProofPack verification FAILED.");
process.exit(outcome.valid && trustOk ? 0 : 1);
