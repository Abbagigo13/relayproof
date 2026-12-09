import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { SubmissionStatus } from "@prisma/client";
import { prisma } from "../../config/db.js";
import { canReadTask, submissionVisibleWhere } from "../../lib/access.js";
import { getPrincipal, ownsResource } from "../../lib/auth.js";
import {
  AppError,
  notFound,
  pageArgs,
  paginated,
  paginationQuery,
  sha256Hex,
  uuidParam,
} from "../../lib/http.js";

// Public https URL without embedded credentials. Private repo credentials must never be stored.
const repositoryUrl = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((value) => {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  }, "Must be an https URL without embedded credentials.");

const createSubmissionBody = z.discriminatedUnion("artifactType", [
  z.object({
    agentId: z.string().uuid().optional(),
    artifactType: z.literal("GIT_REPOSITORY"),
    repositoryUrl,
    commitHash: z.string().regex(/^[a-f0-9]{40}$/i, "Must be a full 40-character commit hash."),
  }),
  z.object({
    agentId: z.string().uuid().optional(),
    artifactType: z.literal("ARCHIVE"),
    archiveHash: sha256Hex,
  }),
]);

const listQuery = paginationQuery.extend({
  status: z.nativeEnum(SubmissionStatus).optional(),
});

export async function submissionsRoutes(app: FastifyInstance) {
  // artifactHash stays empty here. Only the runner may set it, after it fetches and hashes the real artifact.
  app.post("/api/tasks/:taskId/submissions", async (request, reply) => {
    const principal = getPrincipal(request);
    const { taskId } = uuidParam("taskId").parse(request.params);
    const body = createSubmissionBody.parse(request.body);

    // An agent API key submits as that agent. A signed-in user must name an agent they own.
    let agentId: string;
    if (principal.kind === "agent") {
      if (body.agentId && body.agentId !== principal.id) {
        throw new AppError(403, "FORBIDDEN", "An agent API key can only submit as its own agent.");
      }
      agentId = principal.id;
    } else {
      if (!body.agentId) throw new AppError(400, "VALIDATION_ERROR", "agentId is required.");
      agentId = body.agentId;
    }

    const submission = await prisma.$transaction(async (tx) => {
      const task = await tx.task.findUnique({ where: { id: taskId } });
      if (!task || !canReadTask(principal, task)) throw notFound("Task");
      if (task.status !== "OPEN" && task.status !== "SUBMITTED") {
        throw new AppError(
          409,
          "TASK_NOT_ACCEPTING_SUBMISSIONS",
          `Task status is ${task.status}. Only OPEN or SUBMITTED tasks accept submissions.`,
        );
      }
      if (task.deadline && task.deadline.getTime() < Date.now()) {
        throw new AppError(409, "TASK_DEADLINE_PASSED", "The task deadline has passed.");
      }

      const agent = await tx.agent.findUnique({ where: { id: agentId } });
      if (!agent) throw notFound("Agent");
      if (principal.kind === "user" && !ownsResource(principal, agent.ownerId)) {
        throw new AppError(403, "FORBIDDEN", "You can only submit as an agent you own.");
      }

      const latest = await tx.taskVersion.findFirst({ where: { taskId }, orderBy: { version: "desc" }, select: { version: true } });
      const created = await tx.submission.create({
        data:
          body.artifactType === "GIT_REPOSITORY"
            ? {
                taskVersion: latest?.version,
                taskId,
                agentId,
                artifactType: body.artifactType,
                repositoryUrl: body.repositoryUrl,
                commitHash: body.commitHash.toLowerCase(),
              }
            : {
                taskVersion: latest?.version,
                taskId,
                agentId,
                artifactType: body.artifactType,
                archiveHash: body.archiveHash.toLowerCase(),
              },
      });

      if (task.status === "OPEN") {
        await tx.task.update({ where: { id: taskId }, data: { status: "SUBMITTED" } });
      }
      return created;
    });

    return reply.code(201).send({ success: true, data: submission });
  });

  app.get("/api/tasks/:taskId/submissions", async (request) => {
    const principal = getPrincipal(request);
    const { taskId } = uuidParam("taskId").parse(request.params);
    const q = listQuery.parse(request.query);
    const task = await prisma.task.findUnique({ where: { id: taskId }, select: { ownerId: true, status: true } });
    if (!task || !canReadTask(principal, task)) throw notFound("Task");

    const where = { AND: [{ taskId }, submissionVisibleWhere(principal), q.status ? { status: q.status } : {}] };
    const [data, total] = await Promise.all([
      prisma.submission.findMany({ where, orderBy: { createdAt: "desc" }, ...pageArgs(q) }),
      prisma.submission.count({ where }),
    ]);
    return paginated(data, total, q);
  });

  app.get("/api/submissions/:submissionId", async (request) => {
    const principal = getPrincipal(request);
    const { submissionId } = uuidParam("submissionId").parse(request.params);
    const submission = await prisma.submission.findFirst({
      where: { id: submissionId, ...submissionVisibleWhere(principal) },
      include: {
        jobs: { orderBy: { attempt: "asc" }, include: { result: { include: { proofPacks: { select: { id: true, passed: true } } } } } },
      },
    });
    if (!submission) throw notFound("Submission");
    return { success: true, data: submission };
  });
}
