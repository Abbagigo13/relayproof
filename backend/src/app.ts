import Fastify from "fastify";
import cors from "@fastify/cors";
import { ZodError } from "zod";
import { env } from "./config/env.js";
import { checkDatabase } from "./config/db.js";
import { AppError } from "./lib/http.js";
import { authPlugin } from "./plugins/auth.js";
import { authRoutes } from "./modules/auth/auth.routes.js";
import { agentsRoutes } from "./modules/agents/agents.routes.js";
import { submissionsRoutes } from "./modules/submissions/submissions.routes.js";
import { proofPacksRoutes } from "./modules/proofpacks/proofpacks.routes.js";
import { tasksRoutes } from "./modules/tasks/tasks.routes.js";
import { verificationsRoutes } from "./modules/verifications/verifications.routes.js";

export async function buildApp() {
  const app = Fastify({
    logger: true,
    bodyLimit: 1_048_576,
    trustProxy: env.TRUST_PROXY,
  });

  await app.register(cors, {
    origin: env.FRONTEND_URL,
    methods: ["GET", "POST", "PATCH", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "The request is invalid.",
          details: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        },
      });
    }
    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({
        success: false,
        error: { code: error.code, message: error.message },
      });
    }
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (statusCode && statusCode >= 400 && statusCode < 500) {
      return reply.code(statusCode).send({
        success: false,
        error: { code: "BAD_REQUEST", message: (error as Error).message },
      });
    }
    request.log.error(error);
    return reply.code(500).send({
      success: false,
      error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred." },
    });
  });

  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({
      success: false,
      error: { code: "NOT_FOUND", message: "Route not found." },
    }),
  );

  app.get("/api/health", async () => {
    return {
      success: true,
      service: "RelayProof API",
      status: "operational",
      database: (await checkDatabase()) ? "connected" : "unavailable",
      timestamp: new Date().toISOString(),
    };
  });

  await authPlugin(app); // called directly (not registered) so its hook applies to every route
  await app.register(authRoutes);
  await app.register(agentsRoutes);
  await app.register(tasksRoutes);
  await app.register(submissionsRoutes);
  await app.register(verificationsRoutes);
  await app.register(proofPacksRoutes);

  return app;
}
