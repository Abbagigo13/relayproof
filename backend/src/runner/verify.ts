import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { StepStatus } from "@prisma/client";
import { prisma } from "../config/db.js";
import { fetchGitArtifact, hashTree } from "./artifact.js";
import { RUNNER_VERSION, TEST_DIR, TEST_FILE, TREE_HASH_ALGORITHM, runnerConfig } from "./config.js";
import { ensureImage, removeWorkDir, runStep, type StepResult } from "./container.js";
import { ArtifactError, LogSink, UnverifiableError, run, sha256, stableStringify } from "./util.js";

export interface TestCounts {
  total: number;
  passed: number;
  failed: number;
}

export type Outcome =
  | {
      kind: "completed";
      jobStatus: "SUCCEEDED" | "TIMED_OUT";
      errorCode: string | null;
      buildStatus: StepStatus;
      testStatus: StepStatus;
      exitCode: number | null;
      summary: string;
      tests: TestCounts | null;
      durationMs: number;
      artifactHash: string;
      environmentHash: string;
      reportHash: string;
      reportJson: string;
    }
  // The artifact is invalid or cannot be fetched. This is the submission's problem.
  | { kind: "rejected"; code: string; message: string; artifactHash?: string };

const NETWORK_ERROR = /ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENETUNREACH|network|socket hang up|getaddrinfo/i;

function parseTap(output: string): TestCounts | null {
  const num = (label: string) => {
    const m = new RegExp(`^# ${label} (\\d+)`, "m").exec(output);
    return m ? Number(m[1]) : null;
  };
  const total = num("tests");
  if (total === null) return null;
  // A test file that defines no tests is reported by Node as one passing "test" named after the file.
  if (total === 1 && new RegExp(`^ok 1 - .*${TEST_FILE.replace(".", "\\.")}\\s*$`, "m").test(output)) {
    return { total: 0, passed: 0, failed: 0 };
  }
  return { total, passed: num("pass") ?? 0, failed: num("fail") ?? 0 };
}

async function exists(file: string) {
  return stat(file).then(() => true, () => false);
}

interface StepRecord {
  name: string;
  command: string;
  network: "enabled" | "none";
  exitCode: number | null;
  timedOut: boolean;
  oomKilled: boolean;
  durationMs: number;
}

export async function runVerification(jobId: string, log: LogSink): Promise<Outcome> {
  const job = await prisma.verificationJob.findUnique({
    where: { id: jobId },
    include: { submission: { include: { task: true } } },
  });
  if (!job) throw new Error(`Job ${jobId} not found`);
  const sub = job.submission;
  const started = Date.now();

  if (sub.artifactType !== "GIT_REPOSITORY" || !sub.repositoryUrl || !sub.commitHash) {
    return { kind: "rejected", code: "ARTIFACT_UNSUPPORTED", message: "Only Git repository submissions can be verified for now." };
  }

  // Task configuration problems are not the submission's fault, so they never mark it failed.
  const version = await prisma.taskVersion.findFirst({
    where: { taskId: sub.taskId, ...(sub.taskVersion ? { version: sub.taskVersion } : {}) },
    orderBy: { version: "desc" },
  });
  if (!version) throw new UnverifiableError("TASK_VERSION_MISSING", "The task version for this submission no longer exists.");
  if (!version.testSuite) {
    throw new UnverifiableError("TEST_SUITE_MISSING", "The task has no acceptance tests. The task owner must commit a test suite.");
  }
  if (version.testSuiteHash && sha256(version.testSuite) !== version.testSuiteHash) {
    throw new UnverifiableError("TEST_SUITE_HASH_MISMATCH", "The stored test suite does not match its committed hash.");
  }

  const imageId = await ensureImage();
  const jobDir = path.join(runnerConfig.workDir, jobId);
  const src = path.join(jobDir, "src");

  try {
    log.section("FETCH");
    await mkdir(src, { recursive: true });
    log.write(`repository ${sub.repositoryUrl}\ncommit ${sub.commitHash}\n`);
    await fetchGitArtifact(sub.repositoryUrl, sub.commitHash, src);

    log.section("HASH");
    const tree = await hashTree(src);
    log.write(`${tree.algorithm} ${tree.artifactHash}\nfiles ${tree.fileCount}, bytes ${tree.totalBytes}\n`);
    if (sub.artifactHash && sub.artifactHash !== tree.artifactHash) {
      return { kind: "rejected", code: "ARTIFACT_MISMATCH", message: "The fetched source does not match the artifact hash recorded earlier for this submission.", artifactHash: tree.artifactHash };
    }

    // The committed tests are added after hashing, so they never change the artifact hash.
    await mkdir(path.join(src, TEST_DIR), { recursive: true });
    await writeFile(path.join(src, TEST_DIR, TEST_FILE), version.testSuite, "utf8");
    // The container user is not the host user, so the mounted tree must be writable by it.
    await run("chmod", ["-R", "a+rwX", jobDir], { timeoutMs: 30000 });

    let pkg: { dependencies?: object; devDependencies?: object; scripts?: Record<string, string> } | null = null;
    try {
      pkg = JSON.parse(await readFile(path.join(src, "package.json"), "utf8"));
    } catch {
      pkg = null;
    }
    const hasDeps = !!pkg && Object.keys(pkg.dependencies ?? {}).length + Object.keys(pkg.devDependencies ?? {}).length > 0;
    const hasLock = await exists(path.join(src, "package-lock.json"));
    const hasBuild = typeof pkg?.scripts?.build === "string";

    const steps: StepRecord[] = [];
    let buildStatus: StepStatus = "SKIPPED";
    let testStatus: StepStatus = "SKIPPED";
    let jobStatus = "SUCCEEDED" as "SUCCEEDED" | "TIMED_OUT";
    let errorCode: string | null = null;
    let summary = "";
    let exitCode: number | null = null;
    let tests: TestCounts | null = null;

    const exec = async (name: string, command: string, network: boolean, timeoutSec: number, readOnlySource = false): Promise<StepResult> => {
      log.section(`${name.toUpperCase()}${network ? " (network enabled)" : " (network disabled)"}`);
      log.write(`$ ${command}\n`);
      const result = await runStep({ jobId, step: name, hostDir: src, command, network, readOnlySource, timeoutSec, log });
      log.write(`\nexit ${result.exitCode}${result.timedOut ? " (timed out)" : ""}${result.oomKilled ? " (out of memory)" : ""}, ${result.durationMs} ms\n`);
      // Exit 125 means Docker itself failed to start the container. That is infrastructure, not the submission.
      if (result.exitCode === 125 && !result.timedOut) throw new Error(`Docker could not start the ${name} step.`);
      steps.push({ name, command, network: network ? "enabled" : "none", exitCode: result.exitCode, timedOut: result.timedOut, oomKilled: result.oomKilled, durationMs: result.durationMs });
      return result;
    };

    let failed = false;
    const fail = (kind: "build" | "test", step: StepResult, label: string) => {
      failed = true;
      const status: StepStatus = step.timedOut ? "ERROR" : "FAILED";
      if (kind === "build") buildStatus = status;
      else testStatus = status;
      exitCode = step.exitCode;
      if (step.timedOut) {
        jobStatus = "TIMED_OUT";
        errorCode = "TIMEOUT";
        summary = `${label} timed out.`;
      } else if (step.oomKilled) {
        summary = `${label} exceeded the memory limit.`;
      } else {
        summary = `${label} failed with exit code ${step.exitCode}.`;
      }
    };

    if (hasDeps) {
      const cmd = hasLock ? "npm ci --ignore-scripts --no-audit --no-fund" : "npm install --ignore-scripts --no-audit --no-fund";
      const install = await exec("install", cmd, true, runnerConfig.installTimeoutSec);
      if (install.exitCode !== 0 && !install.timedOut && NETWORK_ERROR.test(install.output)) {
        throw new Error("Dependency installation failed because of a network problem.");
      }
      if (install.exitCode !== 0) fail("build", install, "Dependency installation");
    }

    if (!failed && hasBuild) {
      const build = await exec("build", "npm run build", false, runnerConfig.buildTimeoutSec);
      if (build.exitCode !== 0) fail("build", build, "The build");
      else buildStatus = "PASSED";
    } else if (!failed) {
      buildStatus = hasDeps ? "PASSED" : "SKIPPED";
    }

    if (!failed) {
      const test = await exec("test", `node --test --test-reporter=tap ${TEST_DIR}/${TEST_FILE}`, false, runnerConfig.testTimeoutSec, true);
      tests = parseTap(test.output);
      exitCode = test.exitCode;
      if (test.timedOut || test.exitCode !== 0) {
        fail("test", test, "The acceptance tests");
        if (tests && !test.timedOut) summary = `${tests.passed} of ${tests.total} acceptance tests passed.`;
      } else if (!tests || tests.total === 0) {
        // A run that executed no tests proves nothing.
        testStatus = "FAILED";
        summary = "The acceptance tests ran no tests.";
      } else {
        testStatus = "PASSED";
        summary = `${tests.passed} of ${tests.total} acceptance tests passed.`;
      }
    }

    const environment = {
      runner: RUNNER_VERSION,
      image: runnerConfig.image,
      imageId,
      limits: { memoryMb: runnerConfig.memoryMb, cpus: runnerConfig.cpus, pids: runnerConfig.pidsLimit },
      timeoutsSec: { install: runnerConfig.installTimeoutSec, build: runnerConfig.buildTimeoutSec, test: runnerConfig.testTimeoutSec },
      container: { user: "1000:1000", readOnlyRoot: true, capabilities: "none", noNewPrivileges: true },
    };
    const environmentHash = sha256(stableStringify(environment));
    const durationMs = Date.now() - started;

    const report = {
      schemaVersion: "runner-report/0.1.0",
      jobId,
      submissionId: sub.id,
      taskId: sub.taskId,
      taskVersion: version.version,
      artifact: {
        type: "GIT_REPOSITORY",
        repositoryUrl: sub.repositoryUrl,
        commit: sub.commitHash,
        hashAlgorithm: TREE_HASH_ALGORITHM,
        hash: tree.artifactHash,
        fileCount: tree.fileCount,
        totalBytes: tree.totalBytes,
      },
      commitments: { specificationHash: version.specificationHash, testSuiteHash: version.testSuiteHash },
      environment: { ...environment, hash: environmentHash },
      steps,
      result: { buildStatus, testStatus, exitCode, tests, summary, timedOut: jobStatus === "TIMED_OUT" },
      durationMs,
    };
    const reportJson = stableStringify(report);

    return {
      kind: "completed",
      jobStatus,
      errorCode,
      buildStatus,
      testStatus,
      exitCode,
      summary,
      tests,
      durationMs,
      artifactHash: tree.artifactHash,
      environmentHash,
      reportHash: sha256(reportJson),
      reportJson,
    };
  } catch (error) {
    if (error instanceof ArtifactError) return { kind: "rejected", code: error.code, message: error.message };
    throw error;
  } finally {
    await removeWorkDir(jobDir);
  }
}
