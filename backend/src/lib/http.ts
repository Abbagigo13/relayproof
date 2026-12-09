import { createHash } from "node:crypto";
import { z } from "zod";

export class AppError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new AppError(404, "NOT_FOUND", `${what} not found.`);

export const uuidParam = (name: string) => z.object({ [name]: z.string().uuid() });

export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export function pageArgs(q: { page: number; limit: number }) {
  return { skip: (q.page - 1) * q.limit, take: q.limit };
}

export function paginated<T>(data: T[], total: number, q: { page: number; limit: number }) {
  return {
    success: true,
    data,
    pagination: {
      page: q.page,
      limit: q.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / q.limit)),
    },
  };
}

export const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

export const sha256Hex = z.string().regex(/^[a-f0-9]{64}$/i, "Must be a 64-character SHA-256 hex string.");
