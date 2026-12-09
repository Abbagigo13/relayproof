// Tests ProofPack issuing and verification. Needs Postgres. Uses a throwaway signing key, never the real one.
// Run from backend/: bun run tests/evidence-e2e.ts
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { issuePending } from "../src/evidence/issuer.js";
import { verifyProofPack, type ProofPackDocument, type RunnerReport } from "../src/evidence/proofpack.js";
import { sha256, stableStringify } from "../src/lib/canonical.js";
import { runnerConfig } from "../src/runner/config.js";

const prisma = new PrismaClient();
const account = privateKeyToAccount(generatePrivateKey());
const other = privateKeyToAccount(generatePrivateKey());
const created = { ids: [] as string[], files: [] as string[], user: "", agent: "", tasks: [] as string[], subs: [] as string[], jobs: [] as string[] };
const hex = (c: string) => c.repeat(64);

let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : `  ${detail}`}`);
};

function report(jobId: string, submissionId: string, taskId: string, passed: boolean): RunnerReport {
  return {
    schemaVersion: "runner-report/0.1.0", jobId, submissionId, taskId, taskVersion: 1,
    artifact: { type: "GIT_REPOSITORY", repositoryUrl: "https://example.com/r", commit: "a".repeat(40), hashAlgorithm: "RP-TREE-SHA256-v1", hash: hex(passed ? "1" : "2"), fileCount: 3, totalBytes: 99 },
    commitments: { specificationHash: hex("3"), testSuiteHash: hex("4") },
    environment: { hash: hex("5"), runner: "test" },
    steps: [],
    result: { buildStatus: "SKIPPED", testStatus: passed ? "PASSED" : "FAILED", exitCode: passed ? 0 : 1, tests: { total: 2, passed: passed ? 2 : 1, failed: passed ? 0 : 1 }, summary: "x", timedOut: false },
    durationMs: 1000,
  };
}

const ESCROW = "0x00000000000000000000000000000000e5c20b01";
const FUNDER = "0x000000000000000000000000000000000000f00d";
const WALLET = "0x00000000000000000000000000000000000a9e17";

async function seed(passed: boolean, tamperFileAfter = false, linked = false) {
  const task = await prisma.task.create({
    data: { ownerId: created.user, title: "t", description: "d", requirements: "r", specificationHash: hex("3"), status: "SUBMITTED", ...(linked ? { escrowChainId: 56, escrowContract: ESCROW, escrowFunder: FUNDER } : {}) },
  });
  const sub = await prisma.submission.create({ data: { taskId: task.id, agentId: created.agent, artifactType: "GIT_REPOSITORY", repositoryUrl: "https://example.com/r", commitHash: "a".repeat(40), status: passed ? "PASSED" : "FAILED" } });
  const job = await prisma.verificationJob.create({ data: { submissionId: sub.id, status: "SUCCEEDED" } });
  const text = stableStringify(report(job.id, sub.id, task.id, passed));
  const rel = `reports/${job.id}.json`;
  await mkdir(path.join(runnerConfig.dataDir, "reports"), { recursive: true });
  await writeFile(path.join(runnerConfig.dataDir, rel), tamperFileAfter ? text.replace('"durationMs":1000', '"durationMs":1') : text, "utf8");
  created.files.push(path.join(runnerConfig.dataDir, rel));
  const result = await prisma.verificationResult.create({
    data: { verificationJobId: job.id, buildStatus: "SKIPPED", testStatus: passed ? "PASSED" : "FAILED", reportHash: sha256(text), reportLocation: rel },
  });
  created.tasks.push(task.id);
  created.subs.push(sub.id);
  created.jobs.push(job.id);
  return { result, sub, task };
}

const clone = (d: ProofPackDocument): ProofPackDocument => JSON.parse(JSON.stringify(d));
const failedChecks = async (d: ProofPackDocument) => (await verifyProofPack(d)).checks.filter((c) => !c.ok).map((c) => c.id);

async function main() {
  const user = await prisma.user.create({ data: { email: `ev-${Date.now()}@example.com`, displayName: "ev" } });
  const agent = await prisma.agent.create({ data: { name: "ev", ownerId: user.id, walletAddress: WALLET, walletVerifiedAt: new Date() } });
  created.user = user.id;
  created.agent = agent.id;

  const good = await seed(true);
  const bad = await seed(false);
  const tampered = await seed(true, true);
  const linkedSeed = await seed(true, false, true);

  const issued = await issuePending(account);
  check("issues a pack for each intact report", issued === 3, `issued ${issued}`);
  check("refuses to sign a report that changed after the runner hashed it", (await prisma.proofPack.count({ where: { verificationResultId: tampered.result.id } })) === 0);
  check("does not issue twice", (await issuePending(account)) === 0);

  const passPack = (await prisma.proofPack.findUniqueOrThrow({ where: { verificationResultId: good.result.id } })).document as unknown as ProofPackDocument;
  const failPack = (await prisma.proofPack.findUniqueOrThrow({ where: { verificationResultId: bad.result.id } })).document as unknown as ProofPackDocument;

  check("an unlinked pack has no settlement and a zero agent", passPack.settlement === null && passPack.attestation.message.agent === "0x0000000000000000000000000000000000000000");

  const linkedPack = (await prisma.proofPack.findUniqueOrThrow({ where: { verificationResultId: linkedSeed.result.id } })).document as unknown as ProofPackDocument;
  const vl = await verifyProofPack(linkedPack);
  check("a pack linked to an escrow verifies", vl.valid, JSON.stringify(vl.checks.filter((c) => !c.ok)));
  check(
    "the linked pack is bound to the contract, chain, task id and proven wallet",
    linkedPack.attestation.domain.verifyingContract === ESCROW && linkedPack.attestation.domain.chainId === 56 &&
      linkedPack.attestation.message.agent === WALLET && linkedPack.settlement?.agent === WALLET &&
      linkedPack.attestation.message.taskId === linkedPack.settlement?.onchainTaskId,
  );
  const linkedCases: [string, (d: ProofPackDocument) => void][] = [
    ["a different agent wallet", (d) => { d.settlement!.agent = "0x00000000000000000000000000000000000000aa"; }],
    ["a different signed agent wallet", (d) => { d.attestation.message.agent = "0x00000000000000000000000000000000000000aa"; }],
    ["a different escrow contract", (d) => { d.settlement!.contract = "0x00000000000000000000000000000000000000bb"; }],
    ["a different funder", (d) => { d.settlement!.funder = "0x00000000000000000000000000000000000000cc"; }],
    ["a different chain id", (d) => { d.settlement!.chainId = 97; }],
    ["removing the contract binding", (d) => { delete d.attestation.domain.verifyingContract; }],
    ["dropping the settlement", (d) => { d.settlement = null; }],
  ];
  for (const [name, mutate] of linkedCases) {
    const d = clone(linkedPack);
    mutate(d);
    const failed = await failedChecks(d);
    check(`rejects ${name}`, failed.length > 0, "verified anyway");
  }

  const v1 = await verifyProofPack(passPack);
  check("a passing pack verifies", v1.valid && v1.signer === account.address.toLowerCase(), JSON.stringify(v1.checks.filter((c) => !c.ok)));
  check("a failing result also gets a valid pack", (await verifyProofPack(failPack)).valid && failPack.result.passed === false);
  check("pack does not contain test sources or logs", !JSON.stringify(passPack).includes("testSuite\":\"") && !("log" in passPack));

  const cases: [string, (d: ProofPackDocument) => void, string][] = [
    ["flipping the passed flag", (d) => { d.result.passed = !d.result.passed; }, "bindings"],
    ["flipping the signed passed value", (d) => { d.attestation.message.passed = !d.attestation.message.passed; }, "bindings"],
    ["editing the report without updating the hash", (d) => { d.report.document.result.summary = "edited"; }, "report-hash"],
    ["editing the report and recomputing its hash", (d) => { d.report.document.durationMs = 5; d.report.hash = sha256(stableStringify(d.report.document)); }, "report-hash"],
    ["changing the artifact hash", (d) => { d.artifact.hash = hex("9"); }, "bindings"],
    ["changing the specification hash", (d) => { d.commitments.specificationHash = hex("9"); }, "bindings"],
    ["changing the pack id", (d) => { d.id = "00000000-0000-4000-8000-000000000000"; }, "bindings"],
    ["changing the issue time", (d) => { d.issuedAt = new Date(Date.parse(d.issuedAt) + 5000).toISOString(); }, "bindings"],
    ["claiming a different signer", (d) => { d.attestation.signer = other.address.toLowerCase() as `0x${string}`; d.attestation.signerKeyId = other.address.toLowerCase(); }, "signature"],
    ["using another pack's signature", (d) => { d.attestation.signature = failPack.attestation.signature; }, "signature"],
    ["a corrupted signature", (d) => { d.attestation.signature = "0x1234" as `0x${string}`; }, "signature"],
    ["an unsupported schema version", (d) => { d.schemaVersion = "9.9.9"; }, "schema"],
  ];
  for (const [name, mutate, expected] of cases) {
    const d = clone(passPack);
    mutate(d);
    const failed = await failedChecks(d);
    check(`rejects ${name}`, failed.includes(expected), `failed checks: ${failed.join(",") || "none"}`);
  }

  // An attacker who re-signs with their own key still fails the registry check on the server,
  // and verifies offline only as that attacker's address.
  const forged = clone(passPack);
  const { typedDataFor } = await import("../src/evidence/proofpack.js");
  forged.attestation.signature = await other.signTypedData(typedDataFor(forged.attestation.domain, forged.attestation.message));
  forged.attestation.signer = other.address.toLowerCase() as `0x${string}`;
  forged.attestation.signerKeyId = other.address.toLowerCase();
  const vf = await verifyProofPack(forged);
  check("a pack re-signed by another key reports that other signer", vf.valid && vf.signer === other.address.toLowerCase() && vf.signer !== account.address.toLowerCase());
}

async function cleanup() {
  await prisma.proofPack.deleteMany({ where: { submissionId: { in: created.subs } } });
  await prisma.verificationResult.deleteMany({ where: { verificationJobId: { in: created.jobs } } });
  await prisma.verificationJob.deleteMany({ where: { id: { in: created.jobs } } });
  await prisma.submission.deleteMany({ where: { id: { in: created.subs } } });
  await prisma.task.deleteMany({ where: { id: { in: created.tasks } } });
  if (created.agent) await prisma.agent.deleteMany({ where: { id: created.agent } });
  if (created.user) await prisma.user.deleteMany({ where: { id: created.user } });
  for (const f of created.files) await rm(f, { force: true });
  await prisma.$disconnect();
}

main()
  .catch((e) => {
    failures += 1;
    console.error(e);
  })
  .finally(async () => {
    await cleanup();
    console.log(failures === 0 ? "\nAll evidence checks passed." : `\n${failures} check(s) failed.`);
    process.exit(failures === 0 ? 0 : 1);
  });
