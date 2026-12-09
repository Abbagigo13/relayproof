import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../../config/db.js";
import { env } from "../../config/env.js";
import {
  SESSION_TTL_MS,
  assertNotRateLimited,
  clearFailures,
  getPrincipal,
  hashPassword,
  hashToken,
  newSessionToken,
  recordFailure,
  requireUser,
  verifyPassword,
} from "../../lib/auth.js";
import { AppError } from "../../lib/http.js";

const email = z.string().trim().toLowerCase().email().max(254);

const registerBody = z.object({
  email,
  password: z.string().min(10, "Use at least 10 characters.").max(128),
  displayName: z.string().trim().min(1).max(80),
});

const loginBody = z.object({ email, password: z.string().min(1).max(128) });

async function createSession(userId: string) {
  const token = newSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await prisma.session.create({ data: { userId, tokenHash: hashToken(token), expiresAt } });
  // Remove expired sessions for this user while we are here.
  await prisma.session.deleteMany({ where: { userId, expiresAt: { lt: new Date() } } });
  return { token, expiresAt };
}

const publicUser = (u: { id: string; email: string; displayName: string; role: string }) => ({
  id: u.id,
  email: u.email,
  displayName: u.displayName,
  role: u.role,
});

export async function authRoutes(app: FastifyInstance) {
  app.post("/api/auth/register", async (request, reply) => {
    const body = registerBody.parse(request.body);
    try {
      const user = await prisma.user.create({
        data: {
          email: body.email,
          displayName: body.displayName,
          passwordHash: await hashPassword(body.password),
          role: env.ADMIN_EMAILS.includes(body.email) ? "ADMIN" : "USER",
        },
      });
      const session = await createSession(user.id);
      return reply.code(201).send({ success: true, data: { user: publicUser(user), ...session } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new AppError(409, "EMAIL_TAKEN", "An account with this email already exists.");
      }
      throw error;
    }
  });

  app.post("/api/auth/login", async (request) => {
    const body = loginBody.parse(request.body);
    const limiterKey = `${request.ip}|${body.email}`;
    assertNotRateLimited(limiterKey);

    const user = await prisma.user.findUnique({ where: { email: body.email } });
    const ok = await verifyPassword(body.password, user?.passwordHash ?? null);
    if (!user || !ok) {
      recordFailure(limiterKey);
      throw new AppError(401, "INVALID_CREDENTIALS", "Incorrect email or password.");
    }
    clearFailures(limiterKey);
    const session = await createSession(user.id);
    return { success: true, data: { user: publicUser(user), ...session } };
  });

  app.post("/api/auth/logout", async (request) => {
    const user = requireUser(request);
    await prisma.session.deleteMany({ where: { id: user.sessionId } });
    return { success: true, data: null };
  });

  app.get("/api/auth/me", async (request) => {
    const p = getPrincipal(request);
    if (p.kind === "agent") return { success: true, data: { kind: "agent", agentId: p.id } };
    return { success: true, data: { kind: "user", user: publicUser(p) } };
  });
}
