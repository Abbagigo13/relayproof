import { prisma } from "../config/db.js";
import { startIssuerLoop } from "./loop.js";

// The issuer as its own process, so the signing key is never loaded by the API or the runner.
const say = (msg: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ time: new Date().toISOString(), msg, ...extra }));

const issuer = await startIssuerLoop(say);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void issuer.stop().then(() => prisma.$disconnect());
  });
}
