// ProofPack format 1.1.0. This module has no database or filesystem access, so the same
// code can build a pack, verify it on the server, and verify it offline (scripts/verify-proofpack.ts).
import { encodeAbiParameters, keccak256, recoverTypedDataAddress, type Hex } from "viem";
import { sha256, stableStringify } from "../lib/canonical.js";

export const PROOFPACK_SCHEMA_VERSION = "1.1.0";
export const DOMAIN_NAME = "RelayProof";
export const DOMAIN_VERSION = "1";
export const ZERO_BYTES32: Hex = `0x${"0".repeat(64)}`;
export const ZERO_ADDRESS: Hex = `0x${"0".repeat(40)}`;

// EIP-712 structure the evaluator signs. Every hash is a SHA-256 digest stored as bytes32.
// The field order must match ATTESTATION_TYPEHASH in contracts/RelayProofEscrow.sol exactly.
export const ATTESTATION_TYPES = {
  Attestation: [
    { name: "proofPackId", type: "bytes32" },
    { name: "taskId", type: "bytes32" },
    { name: "agent", type: "address" },
    { name: "artifactHash", type: "bytes32" },
    { name: "specificationHash", type: "bytes32" },
    { name: "testSuiteHash", type: "bytes32" },
    { name: "reportHash", type: "bytes32" },
    { name: "passed", type: "bool" },
    { name: "issuedAt", type: "uint64" },
  ],
} as const;

export interface AttestationDomain {
  name: string;
  version: string;
  chainId: number;
  // Present when the pack is bound to an escrow contract.
  verifyingContract?: Hex;
}

// Where a pack can be claimed. The funder and contract are asserted by the task owner when they
// link a funded escrow task; the contract itself decides whether a claim is valid.
export interface Settlement {
  chainId: number;
  contract: Hex;
  funder: Hex;
  onchainTaskId: Hex;
  agent: Hex;
}

export interface AttestationMessage {
  proofPackId: Hex;
  taskId: Hex;
  agent: Hex;
  artifactHash: Hex;
  specificationHash: Hex;
  testSuiteHash: Hex;
  reportHash: Hex;
  passed: boolean;
  issuedAt: string; // unix seconds as a decimal string
}

export interface TestCounts {
  total: number;
  passed: number;
  failed: number;
}

// The report written by the runner. Its stable-JSON SHA-256 is the report hash.
export interface RunnerReport {
  schemaVersion: string;
  jobId: string;
  submissionId: string;
  taskId: string;
  taskVersion: number;
  artifact: {
    type: string;
    repositoryUrl: string;
    commit: string;
    hashAlgorithm: string;
    hash: string;
    fileCount: number;
    totalBytes: number;
  };
  commitments: { specificationHash: string; testSuiteHash: string | null };
  environment: Record<string, unknown> & { hash: string };
  steps: unknown[];
  result: {
    buildStatus: string;
    testStatus: string;
    exitCode: number | null;
    tests: TestCounts | null;
    summary: string;
    timedOut: boolean;
  };
  durationMs: number;
}

export interface ProofPackDocument {
  schemaVersion: string;
  id: string;
  issuedAt: string;
  taskId: string;
  submissionId: string;
  artifact: RunnerReport["artifact"];
  commitments: { taskVersion: number; specificationHash: string; testSuiteHash: string | null };
  settlement: Settlement | null;
  result: RunnerReport["result"] & { passed: boolean };
  report: { hashAlgorithm: string; hash: string; document: RunnerReport };
  attestation: {
    standard: "EIP-712";
    domain: AttestationDomain;
    primaryType: "Attestation";
    message: AttestationMessage;
    signer: Hex;
    signerKeyId: string;
    signature: Hex;
  };
  limitations: string[];
}

export const REPORT_HASH_ALGORITHM = "sha256 over stable JSON (keys sorted, no whitespace)";

export const LIMITATIONS = [
  "This pack records that the listed checks ran against the listed source in the recorded environment. It does not prove the software is correct, complete or free of vulnerabilities.",
  "The acceptance tests are committed by hash only. The pack does not show that the tests are comprehensive.",
  "The evaluator is operated by RelayProof. A valid signature proves the evaluator key signed this record, not that the runner behaved honestly.",
];

export const toBytes32 = (hex: string): Hex => `0x${hex.toLowerCase()}`;
export const uuidToBytes32 = (uuid: string): Hex => `0x${uuid.replace(/-/g, "").toLowerCase().padStart(64, "0")}`;

// Mirrors RelayProofEscrow.taskIdFor: keccak256(abi.encode(funder, offchainTaskId)).
export const onchainTaskId = (funder: string, taskUuid: string): Hex =>
  keccak256(encodeAbiParameters([{ type: "address" }, { type: "bytes32" }], [funder as Hex, uuidToBytes32(taskUuid)]));

export const isPassed = (r: Pick<RunnerReport["result"], "buildStatus" | "testStatus" | "timedOut">) =>
  r.buildStatus !== "FAILED" && r.buildStatus !== "ERROR" && r.testStatus === "PASSED" && !r.timedOut;

export function buildMessage(
  id: string,
  issuedAt: Date,
  report: RunnerReport,
  reportHash: string,
  settlement: Settlement | null,
): AttestationMessage {
  return {
    proofPackId: uuidToBytes32(id),
    taskId: settlement ? settlement.onchainTaskId : uuidToBytes32(report.taskId),
    agent: settlement ? settlement.agent : ZERO_ADDRESS,
    artifactHash: toBytes32(report.artifact.hash),
    specificationHash: toBytes32(report.commitments.specificationHash),
    testSuiteHash: report.commitments.testSuiteHash ? toBytes32(report.commitments.testSuiteHash) : ZERO_BYTES32,
    reportHash: toBytes32(reportHash),
    passed: isPassed(report.result),
    issuedAt: String(Math.floor(issuedAt.getTime() / 1000)),
  };
}

export function typedDataFor(domain: AttestationDomain, message: AttestationMessage) {
  return {
    domain,
    types: ATTESTATION_TYPES,
    primaryType: "Attestation" as const,
    message: { ...message, issuedAt: BigInt(message.issuedAt) },
  };
}

export interface Check {
  id: string;
  label: string;
  ok: boolean;
  detail?: string;
}

export interface VerifyOutcome {
  valid: boolean;
  signer: string | null;
  checks: Check[];
}

const lower = (v: unknown) => String(v).toLowerCase();

// Checks everything that can be checked from the document alone. Whether the signer is a key
// you trust is a separate question that the caller must answer.
export async function verifyProofPack(doc: ProofPackDocument): Promise<VerifyOutcome> {
  const checks: Check[] = [];
  const add = (id: string, label: string, ok: boolean, detail?: string) => checks.push({ id, label, ok, detail });
  let signer: string | null = null;

  add("schema", "Supported schema version", doc?.schemaVersion === PROOFPACK_SCHEMA_VERSION, `schemaVersion ${String(doc?.schemaVersion)}`);

  try {
    const computed = sha256(stableStringify(doc.report.document));
    add("report-hash", "Embedded report matches its hash", computed === doc.report.hash && toBytes32(computed) === lower(doc.attestation.message.reportHash), `computed ${computed}`);
  } catch {
    add("report-hash", "Embedded report matches its hash", false, "The document is malformed.");
  }

  try {
    const { message } = doc.attestation;
    const report = doc.report.document;
    const problems: string[] = [];
    const eq = (name: string, a: unknown, b: unknown) => {
      if (lower(a) !== lower(b)) problems.push(name);
    };
    eq("artifactHash", message.artifactHash, toBytes32(report.artifact.hash));
    eq("pack artifact hash", doc.artifact.hash, report.artifact.hash);
    eq("commit", doc.artifact.commit, report.artifact.commit);
    eq("specificationHash", message.specificationHash, toBytes32(report.commitments.specificationHash));
    eq("pack specification hash", doc.commitments.specificationHash, report.commitments.specificationHash);
    eq("testSuiteHash", message.testSuiteHash, report.commitments.testSuiteHash ? toBytes32(report.commitments.testSuiteHash) : ZERO_BYTES32);
    eq("proofPackId", message.proofPackId, uuidToBytes32(doc.id));
    eq("issuedAt", message.issuedAt, Math.floor(Date.parse(doc.issuedAt) / 1000));
    eq("taskId", doc.taskId, report.taskId);
    const { domain } = doc.attestation;
    const s = doc.settlement;
    if (s) {
      eq("settlement task id", s.onchainTaskId, onchainTaskId(s.funder, report.taskId));
      eq("signed task id", message.taskId, s.onchainTaskId);
      eq("signed agent", message.agent, s.agent);
      eq("verifying contract", domain.verifyingContract ?? "", s.contract);
      eq("chain id", domain.chainId, s.chainId);
    } else {
      eq("signed task id", message.taskId, uuidToBytes32(report.taskId));
      eq("signed agent", message.agent, ZERO_ADDRESS);
      eq("contract binding", domain.verifyingContract ?? "", "");
    }
    eq("submissionId", doc.submissionId, report.submissionId);
    const passed = isPassed(report.result);
    eq("passed", message.passed, passed);
    eq("pack result", doc.result.passed, passed);
    eq("test counts", JSON.stringify(doc.result.tests), JSON.stringify(report.result.tests));
    add("bindings", "Signed values match the report and the pack", problems.length === 0, problems.length ? `Mismatch: ${problems.join(", ")}` : undefined);
  } catch {
    add("bindings", "Signed values match the report and the pack", false, "The document is malformed.");
  }

  try {
    const { domain, message, signature, signer: claimed } = doc.attestation;
    const typed = typedDataFor(domain, message);
    const recovered = await recoverTypedDataAddress({ ...typed, signature });
    signer = recovered.toLowerCase();
    add("signature", "Signature was made by the stated signer", signer === lower(claimed) && lower(doc.attestation.signerKeyId) === lower(claimed), `recovered ${recovered}`);
  } catch {
    add("signature", "Signature was made by the stated signer", false, "The signature could not be checked.");
  }

  return { valid: checks.every((c) => c.ok), signer, checks };
}
