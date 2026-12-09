import type { FastifyInstance } from "fastify";
import { z, ZodError } from "zod";
import { TaskStatus } from "@prisma/client";
import { prisma } from "../../config/db.js";
import { canReadTask, taskVisibleWhere } from "../../lib/access.js";
import { getPrincipal, ownsResource, requireUser } from "../../lib/auth.js";
import {
  AppError,
  notFound,
  pageArgs,
  paginated,
  paginationQuery,
  sha256,
  sha256Hex,
  uuidParam,
} from "../../lib/http.js";

const createTaskBody = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(5000),
  requirements: z.string().trim().min(1).max(20000),
  testSuiteHash: sha256Hex.optional(),
  // Acceptance tests (one JavaScript test file run with node --test). Kept private to the owner and the runner.
  testSuite: z.string().max(100_000).optional(),
  deadline: z.coerce.date().optional(),
});

const updateTaskBody = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(5000),
    deadline: z.coerce.date().nullable(),
    status: z.nativeEnum(TaskStatus),
    // Link to the funded escrow task. The owner asserts it; the contract decides whether claims are valid.
    escrow: z
      .object({
        chainId: z.number().int().positive(),
        contract: z.string().regex(/^0x[a-fA-F0-9]{40}$/, "Must be a 0x-prefixed 20-byte address."),
        funder: z.string().regex(/^0x[a-fA-F0-9]{40}$/, "Must be a 0x-prefixed 20-byte address."),
      })
      .nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Provide at least one field to update.");

const createVersionBody = z.object({
  specification: z.string().trim().min(1).max(20000),
  testSuiteHash: sha256Hex.optional(),
  testSuite: z.string().max(100_000).optional(),
});

// The hash always follows the test suite. A hash given alongside the test suite must match it.
function resolveTestSuite(testSuite: string | undefined, testSuiteHash: string | undefined) {
  if (testSuite === undefined || testSuite.trim() === "") return { testSuite: undefined, testSuiteHash };
  const computed = sha256(testSuite);
  if (testSuiteHash && testSuiteHash.toLowerCase() !== computed) {
    throw new ZodError([{ code: "custom", path: ["testSuiteHash"], message: "Does not match the SHA-256 of the test suite." }]);
  }
  return { testSuite, testSuiteHash: computed };
}

type VersionRow = { testSuite: string | null } & Record<string, unknown>;

// Hidden tests must not leak. Only the owner (and admins) can read the test suite itself.
function presentVersions<T extends VersionRow>(principal: Parameters<typeof ownsResource>[0], ownerId: string | null, versions: T[]) {
  const mine = ownsResource(principal, ownerId);
  return versions.map(({ testSuite, ...rest }) => ({
    ...rest,
    hasTestSuite: testSuite !== null,
    ...(mine ? { testSuite } : {}),
  }));
}

const listQuery = paginationQuery.extend({
  status: z.nativeEnum(TaskStatus).optional(),
});

// Statuses a client may set directly. Later states are driven by verification.
const ALLOWED_TRANSITIONS: Partial<Record<TaskStatus, TaskStatus[]>> = {
  DRAFT: ["OPEN", "CANCELLED"],
  OPEN: ["CANCELLED"],
};

function assertOwner(principal: Parameters<typeof ownsResource>[0], ownerId: string | null) {
  if (!ownsResource(principal, ownerId)) {
    throw new AppError(403, "FORBIDDEN", "Only the task owner can change this task.");
  }
}

export async function tasksRoutes(app: FastifyInstance) {
  app.post("/api/tasks", async (request, reply) => {
    const user = requireUser(request);
    const { testSuite: rawSuite, ...body } = createTaskBody.parse(request.body);
    const specificationHash = sha256(body.requirements);
    const suite = resolveTestSuite(rawSuite, body.testSuiteHash);

    const task = await prisma.task.create({
      data: {
        ...body,
        testSuiteHash: suite.testSuiteHash,
        ownerId: user.id,
        specificationHash,
        versions: {
          create: {
            version: 1,
            specification: body.requirements,
            specificationHash,
            testSuiteHash: suite.testSuiteHash,
            testSuite: suite.testSuite,
          },
        },
      },
      include: { versions: true },
    });
    return reply.code(201).send({ success: true, data: { ...task, versions: presentVersions(user, task.ownerId, task.versions) } });
  });

  app.get("/api/tasks", async (request) => {
    const principal = getPrincipal(request);
    const q = listQuery.parse(request.query);
    const where = { AND: [taskVisibleWhere(principal), q.status ? { status: q.status } : {}] };
    const [data, total] = await Promise.all([
      prisma.task.findMany({ where, orderBy: { createdAt: "desc" }, ...pageArgs(q) }),
      prisma.task.count({ where }),
    ]);
    return paginated(data, total, q);
  });

  app.get("/api/tasks/:taskId", async (request) => {
    const principal = getPrincipal(request);
    const { taskId } = uuidParam("taskId").parse(request.params);
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      include: { versions: { orderBy: { version: "asc" } } },
    });
    if (!task || !canReadTask(principal, task)) throw notFound("Task");
    return { success: true, data: { ...task, versions: presentVersions(principal, task.ownerId, task.versions) } };
  });

  app.patch("/api/tasks/:taskId", async (request) => {
    const principal = requireUser(request);
    const { taskId } = uuidParam("taskId").parse(request.params);
    const body = updateTaskBody.parse(request.body);

    const task = await prisma.task.findUnique({ where: { id: taskId } });
    if (!task || !canReadTask(principal, task)) throw notFound("Task");
    assertOwner(principal, task.ownerId);

    if (body.status && body.status !== task.status) {
      const allowed = ALLOWED_TRANSITIONS[task.status] ?? [];
      if (!allowed.includes(body.status)) {
        throw new AppError(
          409,
          "INVALID_STATE_TRANSITION",
          `Cannot change task status from ${task.status} to ${body.status}.`,
        );
      }
    }

    const { escrow, ...fields } = body;
    const updated = await prisma.task.update({
      where: { id: taskId },
      data: {
        ...fields,
        ...(escrow !== undefined
          ? {
              escrowChainId: escrow?.chainId ?? null,
              escrowContract: escrow?.contract.toLowerCase() ?? null,
              escrowFunder: escrow?.funder.toLowerCase() ?? null,
            }
          : {}),
      },
    });
    return { success: true, data: updated };
  });

  // Requirements are committed by hash. Changing them creates a new version.
  app.post("/api/tasks/:taskId/versions", async (request, reply) => {
    const principal = requireUser(request);
    const { taskId } = uuidParam("taskId").parse(request.params);
    const body = createVersionBody.parse(request.body);

    const result = await prisma.$transaction(async (tx) => {
      const task = await tx.task.findUnique({
        where: { id: taskId },
        include: { versions: { orderBy: { version: "desc" }, take: 1 } },
      });
      if (!task || !canReadTask(principal, task)) throw notFound("Task");
      assertOwner(principal, task.ownerId);
      if (task.status !== "DRAFT" && task.status !== "OPEN") {
        throw new AppError(
          409,
          "TASK_NOT_EDITABLE",
          `Cannot add a version to a task with status ${task.status}.`,
        );
      }

      const specificationHash = sha256(body.specification);
      // Without a new test suite, the previous version's tests carry forward.
      const given = resolveTestSuite(body.testSuite, body.testSuiteHash);
      const previous = task.versions[0];
      const testSuite = given.testSuite ?? (given.testSuiteHash ? undefined : (previous?.testSuite ?? undefined));
      const testSuiteHash = given.testSuiteHash ?? (testSuite !== undefined ? previous?.testSuiteHash : (task.testSuiteHash ?? undefined));
      const version = await tx.taskVersion.create({
        data: {
          taskId,
          version: (previous?.version ?? 0) + 1,
          specification: body.specification,
          specificationHash,
          testSuiteHash,
          testSuite,
        },
      });
      await tx.task.update({
        where: { id: taskId },
        data: { requirements: body.specification, specificationHash, testSuiteHash },
      });
      return { version, ownerId: task.ownerId };
    });

    return reply.code(201).send({ success: true, data: presentVersions(principal, result.ownerId, [result.version])[0] });
  });
}
