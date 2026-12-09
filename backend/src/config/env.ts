import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(4000),
  HOST: z.string().default("0.0.0.0"),
  // Browser origins allowed to call the API (comma-separated). Not needed when the frontend proxies /api.
  FRONTEND_URL: z
    .string()
    .default("http://localhost:5173")
    .transform((value) => value.split(",").map((origin) => origin.trim().replace(/\/$/, "")).filter(Boolean)),
  // Signs ProofPacks inside the API process, for hosts without background workers. Needs the evaluator key.
  RUN_ISSUER: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  // Set to true behind a reverse proxy so request IPs (used by the login rate limit) are the client's.
  TRUST_PROXY: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  // Comma-separated wallet addresses that receive the ADMIN role when they sign in.
  ADMIN_WALLETS: z
    .string()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((address) => address.trim().toLowerCase())
        .filter(Boolean),
    )
    .refine((list) => list.every((a) => /^0x[0-9a-f]{40}$/.test(a)), "ADMIN_WALLETS must be comma-separated 0x addresses."),
});

export const env = envSchema.parse(process.env);
