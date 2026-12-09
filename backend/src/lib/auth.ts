import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { FastifyRequest } from "fastify";
import { AppError } from "./http.js";

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

export type UserPrincipal = {
  kind: "user";
  id: string;
  email: string;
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
const KEY_LENGTH = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, KEY_LENGTH);
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  // Always do the same work, so a missing user is not distinguishable by timing.
  const parts = stored?.split(":") ?? [];
  const valid = parts.length === 3 && parts[0] === "scrypt";
  const salt = valid ? Buffer.from(parts[1]!, "hex") : Buffer.alloc(16);
  const expected = valid ? Buffer.from(parts[2]!, "hex") : Buffer.alloc(KEY_LENGTH);
  const actual = await scrypt(password, salt, KEY_LENGTH);
  return valid && expected.length === KEY_LENGTH && timingSafeEqual(actual, expected);
}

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
