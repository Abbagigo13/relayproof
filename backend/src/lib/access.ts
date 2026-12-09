import type { Prisma } from "@prisma/client";
import { isAdmin, ownsResource, type Principal } from "./auth.js";

// Tasks: owners and admins see everything. Everyone else sees only published (non-draft) tasks.
export function taskVisibleWhere(p: Principal): Prisma.TaskWhereInput {
  if (isAdmin(p)) return {};
  if (p.kind === "user") return { OR: [{ ownerId: p.id }, { status: { not: "DRAFT" } }] };
  return { status: { not: "DRAFT" } };
}

export function canReadTask(p: Principal, task: { ownerId: string | null; status: string }): boolean {
  return ownsResource(p, task.ownerId) || task.status !== "DRAFT";
}

// Submissions: visible to the task owner, the agent's owner, the agent itself, and admins.
export function submissionVisibleWhere(p: Principal): Prisma.SubmissionWhereInput {
  if (isAdmin(p)) return {};
  if (p.kind === "agent") return { agentId: p.id };
  return { OR: [{ task: { ownerId: p.id } }, { agent: { ownerId: p.id } }] };
}

export function jobVisibleWhere(p: Principal): Prisma.VerificationJobWhereInput {
  return { submission: submissionVisibleWhere(p) };
}
