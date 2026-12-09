import type { FastifyInstance } from "fastify";
import { prisma } from "../config/db.js";
import { hashToken, type Principal } from "../lib/auth.js";
import { AppError } from "../lib/http.js";

const PUBLIC_ROUTES = new Set(["/api/health", "/api/auth/nonce", "/api/auth/verify"]);
// Evidence is public by id and the evaluator key list is public, so anyone can verify a ProofPack.
const PUBLIC_GET = [/^\/api\/evaluator$/, /^\/api\/proofpacks\/[0-9a-f-]{36}(\/verify)?$/i];

async function resolvePrincipal(token: string): Promise<Principal | null> {
  const tokenHash = hashToken(token);

  if (token.startsWith("rpa_")) {
    const agent = await prisma.agent.findUnique({
      where: { apiKeyHash: tokenHash },
      select: { id: true, ownerId: true },
    });
    return agent ? { kind: "agent", id: agent.id, ownerId: agent.ownerId } : null;
  }

  if (token.startsWith("rps_")) {
    const session = await prisma.session.findUnique({
      where: { tokenHash },
      include: { user: { select: { id: true, walletAddress: true, displayName: true, role: true } } },
    });
    if (!session || session.expiresAt.getTime() <= Date.now()) return null;
    return { kind: "user", ...session.user, sessionId: session.id };
  }
  return null;
}

// Every route except the public ones requires a valid session token (rps_) or agent API key (rpa_).
export async function authPlugin(app: FastifyInstance) {
  app.decorateRequest("principal", null);

  app.addHook("onRequest", async (request) => {
    if (request.method === "OPTIONS") return;
    const path = request.url.split("?")[0] ?? "";
    if (PUBLIC_ROUTES.has(path)) return;
    if (request.method === "GET" && PUBLIC_GET.some((re) => re.test(path))) return;

    const header = request.headers.authorization;
    const match = typeof header === "string" ? /^Bearer\s+(\S+)$/i.exec(header) : null;
    if (!match) throw new AppError(401, "UNAUTHENTICATED", "Authentication is required.");

    const principal = await resolvePrincipal(match[1]!);
    if (!principal) throw new AppError(401, "INVALID_CREDENTIALS", "The token is invalid or has expired.");
    request.principal = principal;
  });
}
