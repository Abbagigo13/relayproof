import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Agent, Prisma } from "@prisma/client";
import { prisma } from "../../config/db.js";
import { getPrincipal, isAdmin, newAgentKey, ownsResource, requireUser } from "../../lib/auth.js";
import { verifyWalletLink } from "../../lib/walletLink.js";
import { AppError, notFound, pageArgs, paginated, paginationQuery, uuidParam } from "../../lib/http.js";

const createAgentBody = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(1000).optional(),
  walletAddress: z
    .string()
    .regex(/^0x[a-fA-F0-9]{40}$/, "Must be a 0x-prefixed 20-byte address.")
    .optional(),
});

// Never expose the stored key hash.
export function publicAgent(agent: Agent) {
  const { apiKeyHash, ...rest } = agent;
  return { ...rest, hasApiKey: apiKeyHash !== null };
}

const linkWalletBody = z.object({
  address: z.string().regex(/^0x[a-fA-F0-9]{40}$/, "Must be a 0x-prefixed 20-byte address."),
  // 65-byte signature, or 64-byte r||s with `signatureRecovery` (the Agentic Wallet returns them separately).
  signature: z.string().regex(/^(0x)?[a-fA-F0-9]+$/, "Must be a hex signature."),
  signatureRecovery: z.string().regex(/^(0x)?[a-fA-F0-9]{1,2}$/).optional(),
  chainId: z.number().int().positive(),
});

export async function agentsRoutes(app: FastifyInstance) {
  app.post("/api/agents", async (request, reply) => {
    const user = requireUser(request);
    const body = createAgentBody.parse(request.body);
    const key = newAgentKey();
    const agent = await prisma.agent.create({
      data: {
        ...body,
        ownerId: user.id,
        apiKeyHash: key.hash,
        apiKeyPrefix: key.prefix,
        apiKeyCreatedAt: new Date(),
      },
    });
    // The key is returned once and cannot be retrieved again.
    return reply.code(201).send({ success: true, data: { ...publicAgent(agent), apiKey: key.key } });
  });

  app.get("/api/agents", async (request) => {
    const principal = getPrincipal(request);
    const q = paginationQuery.parse(request.query);
    const where: Prisma.AgentWhereInput = isAdmin(principal)
      ? {}
      : principal.kind === "agent"
        ? { id: principal.id }
        : { ownerId: principal.id };
    const [rows, total] = await Promise.all([
      prisma.agent.findMany({ where, orderBy: { createdAt: "desc" }, ...pageArgs(q) }),
      prisma.agent.count({ where }),
    ]);
    return paginated(rows.map(publicAgent), total, q);
  });

  app.get("/api/agents/:agentId", async (request) => {
    const principal = getPrincipal(request);
    const { agentId } = uuidParam("agentId").parse(request.params);
    const agent = await prisma.agent.findUnique({ where: { id: agentId } });
    const allowed = agent && (ownsResource(principal, agent.ownerId) || (principal.kind === "agent" && principal.id === agent.id));
    if (!agent || !allowed) throw notFound("Agent");
    return { success: true, data: publicAgent(agent) };
  });

  // Replaces the key. The previous key stops working immediately.
  app.post("/api/agents/:agentId/api-key", async (request) => {
    const user = requireUser(request);
    const { agentId } = uuidParam("agentId").parse(request.params);
    const agent = await prisma.agent.findUnique({ where: { id: agentId } });
    if (!agent || !ownsResource(user, agent.ownerId)) throw notFound("Agent");

    const key = newAgentKey();
    const updated = await prisma.agent.update({
      where: { id: agentId },
      data: { apiKeyHash: key.hash, apiKeyPrefix: key.prefix, apiKeyCreatedAt: new Date() },
    });
    return { success: true, data: { ...publicAgent(updated), apiKey: key.key } };
  });

  // Proves the owner controls the wallet. Only a proven wallet is put into ProofPacks.
  // EIP-712 signature by an externally owned account (the Binance Agentic Wallet is an MPC-held EOA).
  app.post("/api/agents/:agentId/wallet", async (request) => {
    const principal = requireUser(request);
    const { agentId } = uuidParam("agentId").parse(request.params);
    const body = linkWalletBody.parse(request.body);
    const agent = await prisma.agent.findUnique({ where: { id: agentId } });
    if (!agent || !ownsResource(principal, agent.ownerId)) throw notFound("Agent");

    const valid = await verifyWalletLink({
      address: body.address,
      agentId,
      chainId: body.chainId,
      signature: body.signature,
      signatureRecovery: body.signatureRecovery,
    });
    if (!valid) throw new AppError(400, "INVALID_SIGNATURE", "The signature does not match this wallet and agent.");

    const updated = await prisma.agent.update({
      where: { id: agentId },
      data: { walletAddress: body.address.toLowerCase(), walletVerifiedAt: new Date() },
    });
    return { success: true, data: publicAgent(updated) };
  });
}
