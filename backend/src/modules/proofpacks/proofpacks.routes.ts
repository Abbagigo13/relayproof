import type { FastifyInstance } from "fastify";
import { prisma } from "../../config/db.js";
import { submissionVisibleWhere } from "../../lib/access.js";
import { getPrincipal } from "../../lib/auth.js";
import { notFound, pageArgs, paginated, paginationQuery, uuidParam } from "../../lib/http.js";
import { evaluatorDomain } from "../../evidence/domain.js";
import { ATTESTATION_TYPES, PROOFPACK_SCHEMA_VERSION, verifyProofPack, type ProofPackDocument } from "../../evidence/proofpack.js";
import { z } from "zod";

const listQuery = paginationQuery.extend({
  submissionId: z.string().uuid().optional(),
  passed: z.enum(["true", "false"]).optional(),
});

// ProofPacks are public by id: they hold hashes, results and the signature, never source, tests or logs.
// The list is private and shows only packs for submissions the caller may see.
export async function proofPacksRoutes(app: FastifyInstance) {
  app.get("/api/evaluator", async () => {
    const keys = await prisma.evaluatorKey.findMany({ orderBy: { createdAt: "desc" } });
    return {
      success: true,
      data: {
        standard: "EIP-712",
        schemaVersion: PROOFPACK_SCHEMA_VERSION,
        domain: evaluatorDomain(),
        types: ATTESTATION_TYPES,
        activeSigner: keys.find((k) => k.status === "ACTIVE")?.address ?? null,
        keys: keys.map((k) => ({ address: k.address, status: k.status, since: k.createdAt, retiredAt: k.retiredAt })),
      },
    };
  });

  app.get("/api/proofpacks", async (request) => {
    const principal = getPrincipal(request);
    const q = listQuery.parse(request.query);
    const where = {
      submission: submissionVisibleWhere(principal),
      ...(q.submissionId ? { submissionId: q.submissionId } : {}),
      ...(q.passed ? { passed: q.passed === "true" } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.proofPack.findMany({
        where,
        orderBy: { createdAt: "desc" },
        ...pageArgs(q),
        select: {
          id: true, submissionId: true, passed: true, artifactHash: true, reportHash: true, signer: true, createdAt: true,
          submission: { select: { taskId: true, task: { select: { title: true } } } },
        },
      }),
      prisma.proofPack.count({ where }),
    ]);
    const data = rows.map(({ submission, ...pack }) => ({ ...pack, taskId: submission.taskId, taskTitle: submission.task.title }));
    return paginated(data, total, q);
  });

  app.get("/api/proofpacks/:proofPackId", async (request) => {
    const { proofPackId } = uuidParam("proofPackId").parse(request.params);
    const pack = await prisma.proofPack.findUnique({ where: { id: proofPackId }, select: { document: true } });
    if (!pack) throw notFound("ProofPack");
    return { success: true, data: pack.document };
  });

  // Convenience check on the server. For an independent check, download the pack and run
  // scripts/verify-proofpack.ts (or any EIP-712 library) yourself.
  app.get("/api/proofpacks/:proofPackId/verify", async (request) => {
    const { proofPackId } = uuidParam("proofPackId").parse(request.params);
    const pack = await prisma.proofPack.findUnique({ where: { id: proofPackId } });
    if (!pack) throw notFound("ProofPack");
    const doc = pack.document as unknown as ProofPackDocument;

    const outcome = await verifyProofPack(doc);
    const key = outcome.signer ? await prisma.evaluatorKey.findUnique({ where: { address: outcome.signer } }) : null;
    outcome.checks.push({
      id: "known-signer",
      label: "Signer is a registered RelayProof evaluator key",
      ok: key !== null,
      detail: key ? `${key.status === "ACTIVE" ? "Active" : "Retired"} key since ${key.createdAt.toISOString()}` : "This signer is not registered with this server.",
    });
    outcome.checks.push({
      id: "stored-record",
      label: "Pack matches the stored record",
      ok: pack.reportHash === doc.report?.hash && pack.signature === doc.attestation?.signature && pack.artifactHash === doc.artifact?.hash,
    });
    const valid = outcome.checks.every((c) => c.ok);
    return { success: true, data: { valid, signer: outcome.signer, signerStatus: key?.status ?? "UNKNOWN", checks: outcome.checks } };
  });
}
