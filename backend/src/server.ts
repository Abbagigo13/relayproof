import { buildApp } from "./app.js";
import { env } from "./config/env.js";
import { startIssuerLoop } from "./evidence/loop.js";

const start = async () => {
  const app = await buildApp();

  try {
    await app.listen({
      port: env.PORT,
      host: env.HOST,
    });
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }

  // Optional: sign ProofPacks inside this process. Use it only on hosts without background workers, because
  // it puts the evaluator key in the API's environment. A separate issuer process is the safer setup.
  let issuer: Awaited<ReturnType<typeof startIssuerLoop>> | undefined;
  if (env.RUN_ISSUER) {
    try {
      issuer = await startIssuerLoop((msg, extra) => app.log.info({ ...extra }, msg));
    } catch (error) {
      app.log.error(error, "RUN_ISSUER is set but the issuer could not start");
      process.exit(1);
    }
  }

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      void (async () => {
        await issuer?.stop();
        await app.close();
        process.exit(0);
      })();
    });
  }
};

start();
