import { createHash, randomBytes } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { AppError } from "./http.js";

export type UserPrincipal = {
  kind: "user";
  id: string;
  walletAddress: string | null;
  displayName: string;
  role: "USER" | "ADMIN";
  sessionId: string;
};
export type AgentPrincipal = { kind: "agent"; id: string; ownerId: string | null };
export type Principal = UserPrincipal | AgentPrincipal;

declare module "fastify" {
  interface FastifyRequest {
    principal: Principal | null;
  }
}

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const hashToken = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

export function newSessionToken() {
  return `rps_${randomBytes(32).toString("base64url")}`;
}

export function newAgentKey() {
  const key = `rpa_${randomBytes(32).toString("base64url")}`;
  return { key, hash: hashToken(key), prefix: key.slice(0, 10) };
}

export const isAdmin = (p: Principal) => p.kind === "user" && p.role === "ADMIN";

export function getPrincipal(request: FastifyRequest): Principal {
  if (!request.principal) throw new AppError(401, "UNAUTHENTICATED", "Authentication is required.");
  return request.principal;
}

export function requireUser(request: FastifyRequest): UserPrincipal {
  const principal = getPrincipal(request);
  if (principal.kind !== "user") {
    throw new AppError(403, "FORBIDDEN", "This action requires a signed-in user, not an agent API key.");
  }
  return principal;
}

// True for the resource owner (a user) or an administrator. Resources without an owner are admin-only.
export function ownsResource(p: Principal, ownerId: string | null): boolean {
  return isAdmin(p) || (p.kind === "user" && ownerId !== null && p.id === ownerId);
}

// Simple in-memory limiter for failed sign-ins. Resets on restart; use a shared store in production.
const failures = new Map<string, { count: number; resetAt: number }>();
const MAX_FAILURES = 8;
const WINDOW_MS = 15 * 60 * 1000;

export function assertNotRateLimited(key: string) {
  const entry = failures.get(key);
  if (entry && entry.resetAt > Date.now() && entry.count >= MAX_FAILURES) {
    throw new AppError(429, "RATE_LIMITED", "Too many failed attempts. Try again later.");
  }
}

export function recordFailure(key: string) {
  const now = Date.now();
  const entry = failures.get(key);
  if (!entry || entry.resetAt <= now) failures.set(key, { count: 1, resetAt: now + WINDOW_MS });
  else entry.count += 1;
}

export const clearFailures = (key: string) => failures.delete(key);

// Counts every call (not only failures), for endpoints that anyone can hit, such as requesting a challenge.
const hits = new Map<string, { count: number; resetAt: number }>();

export function consumeRateLimit(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const entry = hits.get(key);
  if (!entry || entry.resetAt <= now) {
    hits.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  entry.count += 1;
  if (entry.count > max) throw new AppError(429, "RATE_LIMITED", "Too many requests. Try again later.");
}
