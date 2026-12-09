import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { getAddress, isAddress, verifyMessage } from "viem";
import { z } from "zod";
import { prisma } from "../../config/db.js";
import { env } from "../../config/env.js";
import {
  SESSION_TTL_MS,
  assertNotRateLimited,
  clearFailures,
  consumeRateLimit,
  getPrincipal,
  hashToken,
  newSessionToken,
  recordFailure,
  requireUser,
} from "../../lib/auth.js";
import { AppError } from "../../lib/http.js";

const CHALLENGE_TTL_MS = 10 * 60 * 1000;

const nonceBody = z.object({ address: z.string().refine((a) => isAddress(a, { strict: false }), "Enter a valid wallet address.") });
const verifyBody = z.object({
  nonce: z.string().regex(/^[0-9a-f]{32}$/, "Invalid nonce."),
  signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/, "Invalid signature."),
});

// Browsers send the page's origin. In production only the configured frontend may ask for a challenge,
// so another website cannot ask your wallet to sign in to RelayProof on its behalf.
function signInDomain(request: FastifyRequest): string {
  const origin = request.headers.origin;
  if (!origin) return "relayproof";
  if (env.NODE_ENV === "production" && !env.FRONTEND_URL.includes(origin.replace(/\/$/, ""))) {
    throw new AppError(403, "ORIGIN_NOT_ALLOWED", "Sign-in is not allowed from this website.");
  }
  try {
    return new URL(origin).host;
  } catch {
    return "relayproof";
  }
}

function buildMessage(domain: string, address: string, nonce: string, issuedAt: Date, expiresAt: Date) {
  return [
    "RelayProof wants you to sign in with your wallet.",
    "",
    `Domain: ${domain}`,
    `Address: ${address}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt.toISOString()}`,
    `Expires: ${expiresAt.toISOString()}`,
    "",
    "Signing only proves you control this wallet. It sends no transaction and costs no gas.",
  ].join("\n");
}

const shortAddress = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

const publicUser = (u: { id: string; walletAddress: string | null; displayName: string; role: string }) => ({
  id: u.id,
  walletAddress: u.walletAddress,
  displayName: u.displayName,
  role: u.role,
});

async function createSession(userId: string) {
  const token = newSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await prisma.session.create({ data: { userId, tokenHash: hashToken(token), expiresAt } });
  await prisma.session.deleteMany({ where: { userId, expiresAt: { lt: new Date() } } });
  return { token, expiresAt };
}

export async function authRoutes(app: FastifyInstance) {
  // Step 1: ask for a one-time message to sign.
  app.post("/api/auth/nonce", async (request) => {
    const body = nonceBody.parse(request.body);
    consumeRateLimit(`nonce|${request.ip}`, 30, 15 * 60 * 1000);
    const domain = signInDomain(request);
    const address = getAddress(body.address);
    const nonce = randomBytes(16).toString("hex");
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + CHALLENGE_TTL_MS);
    const message = buildMessage(domain, address, nonce, issuedAt, expiresAt);

    await prisma.authChallenge.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 60 * 60 * 1000) } } });
    await prisma.authChallenge.create({ data: { address: address.toLowerCase(), nonce, message, expiresAt } });
    return { success: true, data: { message, nonce, expiresAt } };
  });

  // Step 2: send the signature. A challenge works once, and only for the address it was issued to.
  app.post("/api/auth/verify", async (request) => {
    const body = verifyBody.parse(request.body);
    const limiterKey = `verify|${request.ip}`;
    assertNotRateLimited(limiterKey);

    const challenge = await prisma.authChallenge.findUnique({ where: { nonce: body.nonce } });
    // Delete first, so one challenge can never be used twice, even by two requests at the same time.
    const removed = challenge ? await prisma.authChallenge.deleteMany({ where: { id: challenge.id } }) : { count: 0 };
    if (!challenge || removed.count !== 1 || challenge.expiresAt.getTime() <= Date.now()) {
      recordFailure(limiterKey);
      throw new AppError(401, "INVALID_CHALLENGE", "This sign-in request has expired or was already used. Try again.");
    }

    let valid = false;
    try {
      valid = await verifyMessage({ address: getAddress(challenge.address), message: challenge.message, signature: body.signature as `0x${string}` });
    } catch {
      valid = false;
    }
    if (!valid) {
      recordFailure(limiterKey);
      throw new AppError(401, "INVALID_SIGNATURE", "The signature does not match this wallet.");
    }
    clearFailures(limiterKey);

    const address = getAddress(challenge.address);
    const wantsAdmin = env.ADMIN_WALLETS.includes(challenge.address);
    const existing = await prisma.user.findUnique({ where: { walletAddress: challenge.address } });
    const user = existing
      ? wantsAdmin && existing.role !== "ADMIN"
        ? await prisma.user.update({ where: { id: existing.id }, data: { role: "ADMIN" } })
        : existing
      : await prisma.user.create({
          data: { walletAddress: challenge.address, displayName: shortAddress(address), role: wantsAdmin ? "ADMIN" : "USER" },
        });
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
    return { success: true, data: { kind: "user", user: publicUser({ ...p, walletAddress: p.walletAddress }) } };
  });
}
