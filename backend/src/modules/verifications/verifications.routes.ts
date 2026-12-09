import type { FastifyInstance } from "fastify";
import { Prisma, JobStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../../config/db.js";
import { jobVisibleWhere, submissionVisibleWhere } from "../../lib/access.js";
import { getPrincipal, ownsResource } from "../../lib/auth.js";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { runnerConfig } from "../../runner/config.js";
import {
  AppError,
  notFound,
  pageArgs,
  paginated,
  paginationQuery,
  uuidParam,
} from "../../lib/http.js";

const listQuery = paginationQuery.extend({
  status: z.nativeEnum(JobStatus).optional(),
  submissionId: z.string().uuid().optional(),
});

const ACTIVE_JOB_ERROR = new AppError(
  409,
  "VERIFICATION_ALREADY_ACTIVE",
  "This submission already has a queued or running verification.",
);

export async function verificationsRoutes(app: FastifyInstance) {
  // Creates a QUEUED job. No runner exists yet, so jobs stay QUEUED until Phase 5.
  app.post("/api/submissions/:submissionId/verifications", async (request, reply) => {
    const principal = getPrincipal(request);
    const { submissionId } = uuidParam("submissionId").parse(request.params);

    try {
      const job = await prisma.$transaction(async (tx) => {
        const submission = await tx.submission.findFirst({ where: { id: submissionId, ...submissionVisibleWhere(principal) } });
        if (!submission) throw notFound("Submission");

        const active = await tx.verificationJob.findFirst({
          where: { submissionId, status: { in: ["QUEUED", "RUNNING"] } },
          select: { id: true },
        });
        if (active) throw ACTIVE_JOB_ERROR;

        const attempts = await tx.verificationJob.count({ where: { submissionId } });
        const created = await tx.verificationJob.create({
          data: { submissionId, attempt: attempts + 1 },
        });
        await tx.submission.update({ where: { id: submissionId }, data: { status: "QUEUED" } });
        return created;
      });
      return reply.code(202).send({ success: true, data: job });
    } catch (error) {
      // The database enforces one active job per submission, so a concurrent request ends up here.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw ACTIVE_JOB_ERROR;
      }
      throw error;
    }
  });

  app.get("/api/verifications", async (request) => {
    const principal = getPrincipal(request);
    const q = listQuery.parse(request.query);
    const where = {
      ...jobVisibleWhere(principal),
      ...(q.status ? { status: q.status } : {}),
      ...(q.submissionId ? { submissionId: q.submissionId } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.verificationJob.findMany({ where, orderBy: { createdAt: "desc" }, ...pageArgs(q) }),
      prisma.verificationJob.count({ where }),
    ]);
    return paginated(data, total, q);
  });

  app.get("/api/verifications/:verificationId", async (request) => {
    const principal = getPrincipal(request);
    const { verificationId } = uuidParam("verificationId").parse(request.params);
    const job = await prisma.verificationJob.findFirst({
      where: { id: verificationId, ...jobVisibleWhere(principal) },
      include: { result: true },
    });
    if (!job) throw notFound("Verification");
    return { success: true, data: job };
  });

  // Logs can quote the committed (hidden) tests, so only the task owner and admins can read them.
  app.get("/api/verifications/:verificationId/logs", async (request) => {
    const principal = getPrincipal(request);
    const { verificationId } = uuidParam("verificationId").parse(request.params);
    const job = await prisma.verificationJob.findFirst({
      where: { id: verificationId, ...jobVisibleWhere(principal) },
      select: { id: true, submission: { select: { task: { select: { ownerId: true } } } } },
    });
    if (!job) throw notFound("Verification");
    if (!ownsResource(principal, job.submission.task.ownerId)) {
      throw new AppError(403, "FORBIDDEN", "Execution logs are visible to the task owner only.");
    }
    const artifact = await prisma.verificationArtifact.findUnique({ where: { jobId: job.id }, select: { logText: true } });
    // Logs from before they moved to the database are still in a file named after the validated job id.
    const log = artifact?.logText ?? (await readFile(path.join(runnerConfig.dataDir, "logs", `${job.id}.log`), "utf8").catch(() => null));
    return { success: true, data: { available: log !== null, log: log ?? "", truncated: log?.includes("[log truncated]") ?? false } };
  });
}
