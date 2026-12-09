import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Prisma } from "@prisma/client";
import type { PrivateKeyAccount } from "viem/accounts";
import { prisma } from "../config/db.js";
import { sha256 } from "../lib/canonical.js";
import { runnerConfig } from "../runner/config.js";
import { evaluatorDomain } from "./domain.js";
import {
  LIMITATIONS,
  PROOFPACK_SCHEMA_VERSION,
  REPORT_HASH_ALGORITHM,
  buildMessage,
  isPassed,
  onchainTaskId,
  ZERO_ADDRESS,
  type Settlement,
  typedDataFor,
  type ProofPackDocument,
  type RunnerReport,
} from "./proofpack.js";

// Records the active signing address so verifiers can tell trusted keys from unknown ones.
export async function registerSigningKey(address: string) {
  const addr = address.toLowerCase();
  await prisma.$transaction([
    prisma.evaluatorKey.updateMany({ where: { address: { not: addr }, status: "ACTIVE" }, data: { status: "RETIRED", retiredAt: new Date() } }),
    prisma.evaluatorKey.upsert({ where: { address: addr }, create: { address: addr }, update: { status: "ACTIVE", retiredAt: null } }),
  ]);
}

// Issues a ProofPack for every completed verification that has a runner report and no pack yet.
export async function issuePending(account: PrivateKeyAccount, log: (msg: string, extra?: Record<string, unknown>) => void = () => undefined): Promise<number> {
  const results = await prisma.verificationResult.findMany({
    where: { reportHash: { not: null }, proofPacks: { none: {} } },
    include: { job: { select: { id: true, submissionId: true, artifact: { select: { reportJson: true } } } } },
    orderBy: { createdAt: "asc" },
    take: 20,
  });

  let issued = 0;
  for (const result of results) {
    try {
      // Never sign a report that no longer matches the hash the runner recorded.
      // Reports are in the database. Results from before that change still point at a file.
      const text = result.job.artifact?.reportJson ?? (result.reportLocation ? await readFile(path.join(runnerConfig.dataDir, result.reportLocation), "utf8").catch(() => null) : null);
      if (text === null) {
        log("no report is stored for this result yet, not signing", { resultId: result.id });
        continue;
      }
      if (sha256(text) !== result.reportHash) {
        log("report does not match its recorded hash, not signing", { resultId: result.id });
        continue;
      }
      const report = JSON.parse(text) as RunnerReport;
      if (report.jobId !== result.job.id || report.submissionId !== result.job.submissionId) {
        log("report belongs to a different job, not signing", { resultId: result.id });
        continue;
      }

      // If the task is linked to a funded escrow, bind the pack to that contract and to the agent's
      // proven wallet, so the contract can pay out against it and nobody else can reuse the pack.
      const submission = await prisma.submission.findUnique({
        where: { id: report.submissionId },
        select: { task: { select: { escrowChainId: true, escrowContract: true, escrowFunder: true } }, agent: { select: { walletAddress: true, walletVerifiedAt: true } } },
      });
      const link = submission?.task;
      const wallet = submission?.agent.walletVerifiedAt ? submission.agent.walletAddress : null;
      const settlement: Settlement | null =
        link?.escrowChainId && link.escrowContract && link.escrowFunder
          ? {
              chainId: link.escrowChainId,
              contract: link.escrowContract as `0x${string}`,
              funder: link.escrowFunder as `0x${string}`,
              onchainTaskId: onchainTaskId(link.escrowFunder, report.taskId),
              agent: (wallet?.toLowerCase() as `0x${string}` | undefined) ?? ZERO_ADDRESS,
            }
          : null;

      const id = randomUUID();
      const issuedAt = new Date();
      const domain = settlement ? { ...evaluatorDomain(), chainId: settlement.chainId, verifyingContract: settlement.contract } : evaluatorDomain();
      const message = buildMessage(id, issuedAt, report, result.reportHash!, settlement);
      const signature = await account.signTypedData(typedDataFor(domain, message));
      const signer = account.address.toLowerCase() as `0x${string}`;

      const document: ProofPackDocument = {
        schemaVersion: PROOFPACK_SCHEMA_VERSION,
        id,
        issuedAt: issuedAt.toISOString(),
        taskId: report.taskId,
        submissionId: report.submissionId,
        artifact: report.artifact,
        commitments: { taskVersion: report.taskVersion, specificationHash: report.commitments.specificationHash, testSuiteHash: report.commitments.testSuiteHash },
        settlement,
        result: { ...report.result, passed: isPassed(report.result) },
        report: { hashAlgorithm: REPORT_HASH_ALGORITHM, hash: result.reportHash!, document: report },
        attestation: { standard: "EIP-712", domain, primaryType: "Attestation", message, signer, signerKeyId: signer, signature },
        limitations: LIMITATIONS,
      };

      await prisma.proofPack.create({
        data: {
          id,
          submissionId: report.submissionId,
          verificationResultId: result.id,
          schemaVersion: PROOFPACK_SCHEMA_VERSION,
          artifactHash: report.artifact.hash,
          specificationHash: report.commitments.specificationHash,
          testSuiteHash: report.commitments.testSuiteHash,
          reportHash: result.reportHash!,
          passed: document.result.passed,
          signature,
          signer,
          signerKeyId: signer,
          document: document as unknown as Prisma.InputJsonValue,
          createdAt: issuedAt,
        },
      });
      issued += 1;
      log("proofpack issued", { id, passed: document.result.passed });
    } catch (error) {
      // Another issuer may have created it first. Anything else is retried on the next pass.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") continue;
      log("could not issue proofpack", { resultId: result.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return issued;
}
