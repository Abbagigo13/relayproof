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
  // Set to true behind a reverse proxy so request IPs (used by the login rate limit) are the client's.
  TRUST_PROXY: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  // Comma-separated emails that receive the ADMIN role when they register.
  ADMIN_EMAILS: z
    .string()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean),
    ),
});

export const env = envSchema.parse(process.env);
