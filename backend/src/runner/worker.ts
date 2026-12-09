import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { Prisma } from "@prisma/client";
import { prisma } from "../config/db.js";
import { RUNNER_VERSION, runnerConfig } from "./config.js";
import { runVerification, type Outcome } from "./verify.js";
import { LogSink, UnverifiableError, run } from "./util.js";

// The runner is a separate process from the API. It claims QUEUED jobs from the database,
// runs them in disposable containers, and records the outcome. The API never executes submitted code.

const say = (msg: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ time: new Date().toISOString(), msg, ...extra }));

async function claimJob(): Promise<string | null> {
  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    UPDATE "VerificationJob"
    SET "status" = 'RUNNING',
        "startedAt" = COALESCE("startedAt", now()),
        "runCount" = "runCount" + 1,
        "runnerVersion" = ${RUNNER_VERSION},
        "leaseExpiresAt" = now() + (${runnerConfig.leaseSec} * interval '1 second')
    WHERE "id" = (
      SELECT "id" FROM "VerificationJob"
      WHERE "status" = 'QUEUED' AND "availableAt" <= now()
      ORDER BY "createdAt"
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING "id"`);
  return rows[0]?.id ?? null;
}

// A runner that crashed mid-job leaves it RUNNING with an expired lease. Requeue it, or fail it after too many runs.
async function recoverStaleJobs() {
  const stale = await prisma.verificationJob.findMany({
    where: { status: "RUNNING", leaseExpiresAt: { lt: new Date() } },
    select: { id: true, runCount: true, submissionId: true },
  });
  for (const job of stale) {
    say("recovering stale job", { jobId: job.id, runCount: job.runCount });
    await releaseAfterInfrastructureError(job.id, job.submissionId, job.runCount, "RUNNER_LOST");
  }
}

async function writeFiles(jobId: string, log: LogSink, reportJson?: string) {
  const logDir = path.join(runnerConfig.dataDir, "logs");
  await mkdir(logDir, { recursive: true });
  await writeFile(path.join(logDir, `${jobId}.log`), log.toString(), "utf8");
  if (reportJson) {
    const reportDir = path.join(runnerConfig.dataDir, "reports");
    await mkdir(reportDir, { recursive: true });
    await writeFile(path.join(reportDir, `${jobId}.json`), reportJson, "utf8");
  }
}

// Infrastructure problems are retried. They never mark the submission as failed.
async function releaseAfterInfrastructureError(jobId: string, submissionId: string, runCount: number, code: string) {
  if (runCount < runnerConfig.maxRuns) {
    const delaySec = runnerConfig.retryBackoffSec * runCount;
    await prisma.verificationJob.update({
      where: { id: jobId },
      data: { status: "QUEUED", errorCode: code, leaseExpiresAt: null, availableAt: new Date(Date.now() + delaySec * 1000) },
    });
    await prisma.submission.update({ where: { id: submissionId }, data: { status: "QUEUED" } });
    say("job requeued", { jobId, runCount, delaySec, code });
  } else {
    await finishWithoutResult(jobId, submissionId, "INFRASTRUCTURE_ERROR");
    say("job failed after retries", { jobId, runCount });
  }
}

async function finishWithoutResult(jobId: string, submissionId: string, errorCode: string) {
  await prisma.$transaction([
    prisma.verificationJob.update({ where: { id: jobId }, data: { status: "FAILED", errorCode, completedAt: new Date(), leaseExpiresAt: null } }),
    prisma.submission.update({ where: { id: submissionId }, data: { status: "RECEIVED" } }),
  ]);
}

async function record(jobId: string, submissionId: string, outcome: Outcome, log: LogSink) {
  if (outcome.kind === "rejected") {
    await writeFiles(jobId, log);
    await prisma.$transaction([
      prisma.verificationResult.create({
        data: { verificationJobId: jobId, buildStatus: "SKIPPED", testStatus: "SKIPPED", summary: outcome.message, logLocation: `logs/${jobId}.log` },
      }),
      prisma.verificationJob.update({ where: { id: jobId }, data: { status: "FAILED", errorCode: outcome.code, completedAt: new Date(), leaseExpiresAt: null } }),
      prisma.submission.update({
        where: { id: submissionId },
        data: { status: "REJECTED", ...(outcome.artifactHash ? { artifactHash: outcome.artifactHash } : {}) },
      }),
    ]);
    return;
  }

  await writeFiles(jobId, log, outcome.reportJson);
  const passed = outcome.buildStatus !== "FAILED" && outcome.buildStatus !== "ERROR" && outcome.testStatus === "PASSED";
  await prisma.$transaction([
    prisma.verificationResult.create({
      data: {
        verificationJobId: jobId,
        buildStatus: outcome.buildStatus,
        testStatus: outcome.testStatus,
        exitCode: outcome.exitCode,
        environmentHash: outcome.environmentHash,
        reportHash: outcome.reportHash,
        summary: outcome.summary,
        testsTotal: outcome.tests?.total,
        testsPassed: outcome.tests?.passed,
        testsFailed: outcome.tests?.failed,
        durationMs: outcome.durationMs,
        logLocation: `logs/${jobId}.log`,
        reportLocation: `reports/${jobId}.json`,
      },
    }),
    prisma.verificationJob.update({
      where: { id: jobId },
      data: { status: outcome.jobStatus, errorCode: outcome.errorCode, completedAt: new Date(), leaseExpiresAt: null },
    }),
    prisma.submission.update({
      where: { id: submissionId },
      data: { status: passed ? "PASSED" : "FAILED", artifactHash: outcome.artifactHash },
    }),
  ]);
}

async function processJob(jobId: string) {
  const job = await prisma.verificationJob.findUniqueOrThrow({ where: { id: jobId }, select: { submissionId: true, runCount: true } });
  await prisma.submission.update({ where: { id: job.submissionId }, data: { status: "VERIFYING" } });
  const log = new LogSink(runnerConfig.maxLogBytes);
  say("job started", { jobId, run: job.runCount });

  try {
    const outcome = await runVerification(jobId, log);
    await record(jobId, job.submissionId, outcome, log);
    say("job finished", { jobId, kind: outcome.kind, ...(outcome.kind === "completed" ? { build: outcome.buildStatus, test: outcome.testStatus } : { code: outcome.code }) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.section("RUNNER ERROR");
    log.write(`${message}\n`);
    await writeFiles(jobId, log).catch(() => undefined);
    if (error instanceof UnverifiableError) {
      await finishWithoutResult(jobId, job.submissionId, error.code);
      say("job could not be verified", { jobId, code: error.code });
    } else {
      say("infrastructure error", { jobId, error: message });
      await releaseAfterInfrastructureError(jobId, job.submissionId, job.runCount, "INFRASTRUCTURE_ERROR");
    }
  }
}

let stopping = false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const docker = await run("docker", ["version", "--format", "{{.Server.Version}}"], { timeoutMs: 15000 }).catch(() => null);
  if (!docker || docker.code !== 0) {
    console.error("Docker is not available. The runner needs a Docker daemon to execute submissions.");
    process.exit(1);
  }
  say("runner started", { version: RUNNER_VERSION, image: runnerConfig.image, docker: docker.stdout.trim(), localRepos: runnerConfig.allowLocalRepos });

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      say("stopping after the current job");
      stopping = true;
    });
  }

  while (!stopping) {
    try {
      await recoverStaleJobs();
      const id = await claimJob();
      if (id) {
        await processJob(id);
        continue;
      }
    } catch (error) {
      say("loop error", { error: error instanceof Error ? error.message : String(error) });
    }
    await sleep(runnerConfig.pollMs);
  }
  await prisma.$disconnect();
}

void main();
