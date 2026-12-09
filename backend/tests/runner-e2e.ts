// End-to-end test for the verification runner. Needs Postgres, Docker and git.
// Run from backend/: bun run tests/runner-e2e.ts
// It builds local Git fixtures, queues jobs directly in the database (the API only accepts https URLs)
// and runs the real worker with RUNNER_ALLOW_LOCAL_REPOS=true. Test data is removed at the end.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const root = mkdtempSync(path.join(tmpdir(), "rp-fixtures-"));
const created = { users: [] as string[], agents: [] as string[], tasks: [] as string[], subs: [] as string[], jobs: [] as string[] };

function repo(name: string, files: Record<string, string>, opts: { symlink?: boolean } = {}): { url: string; commit: string } {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), content);
  }
  if (opts.symlink) symlinkSync("/etc/passwd", path.join(dir, "link"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd: dir, stdio: "pipe" });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "fixture");
  return { url: `file://${dir}`, commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir }).toString().trim() };
}

const ADD_OK = `export const add = (a, b) => a + b;\n`;
const ADD_BAD = `export const add = (a, b) => a - b;\n`;
const PKG = JSON.stringify({ name: "fx", type: "module" });
const SUITE = `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../index.js';\ntest('adds', () => assert.equal(add(1, 2), 3));\ntest('adds negatives', () => assert.equal(add(-1, 1), 0));\n`;

interface Case {
  name: string;
  files?: Record<string, string>;
  symlink?: boolean;
  commit?: string;
  suite?: string | null;
  expect: { job: string; submission: string; build?: string; test?: string; code?: string | null; tests?: [number, number] };
}

const cases: Case[] = [
  { name: "passes", files: { "index.js": ADD_OK, "package.json": PKG }, suite: SUITE, expect: { job: "SUCCEEDED", submission: "PASSED", build: "SKIPPED", test: "PASSED", tests: [2, 2] } },
  { name: "passes again (same artifact hash)", files: { "index.js": ADD_OK, "package.json": PKG }, suite: SUITE, expect: { job: "SUCCEEDED", submission: "PASSED", test: "PASSED" } },
  { name: "tests fail", files: { "index.js": ADD_BAD, "package.json": PKG }, suite: SUITE, expect: { job: "SUCCEEDED", submission: "FAILED", test: "FAILED", tests: [2, 0] } },
  {
    name: "build passes and writes output",
    files: { "index.js": ADD_OK, "package.json": JSON.stringify({ type: "module", scripts: { build: "node -e \"require('fs').writeFileSync('built.txt','ok')\"" } }) },
    suite: SUITE,
    expect: { job: "SUCCEEDED", submission: "PASSED", build: "PASSED", test: "PASSED" },
  },
  {
    name: "build fails",
    files: { "index.js": ADD_OK, "package.json": JSON.stringify({ type: "module", scripts: { build: "exit 3" } }) },
    suite: SUITE,
    expect: { job: "SUCCEEDED", submission: "FAILED", build: "FAILED", test: "SKIPPED" },
  },
  {
    name: "test times out",
    files: { "index.js": ADD_OK, "package.json": PKG },
    suite: `import test from 'node:test';\ntest('spins', () => { while (true) {} });\n`,
    expect: { job: "TIMED_OUT", submission: "FAILED", test: "ERROR", code: "TIMEOUT" },
  },
  {
    name: "network is blocked while testing",
    files: { "index.js": ADD_OK, "package.json": PKG },
    suite: `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('no network', async () => { await assert.rejects(fetch('http://1.1.1.1', { signal: AbortSignal.timeout(4000) })); });\n`,
    expect: { job: "SUCCEEDED", submission: "PASSED", test: "PASSED" },
  },
  {
    name: "runs unprivileged on a read-only system",
    files: { "index.js": ADD_OK, "package.json": PKG },
    suite: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport fs from 'node:fs';\ntest('uid', () => assert.equal(process.getuid(), 1000));\ntest('cannot write /etc', () => assert.throws(() => fs.writeFileSync('/etc/pwned', 'x')));\ntest('no host secrets', () => assert.equal(process.env.DATABASE_URL, undefined));\ntest('no docker socket', () => assert.equal(fs.existsSync('/var/run/docker.sock'), false));\n`,
    expect: { job: "SUCCEEDED", submission: "PASSED", test: "PASSED", tests: [4, 4] },
  },
  { name: "tests that run nothing do not pass", files: { "index.js": ADD_OK, "package.json": PKG }, suite: `// no tests\n`, expect: { job: "SUCCEEDED", submission: "FAILED", test: "FAILED" } },
  { name: "unknown commit is rejected", files: { "index.js": ADD_OK }, commit: "a".repeat(40), suite: SUITE, expect: { job: "FAILED", submission: "REJECTED", code: "ARTIFACT_UNAVAILABLE" } },
  { name: "symlink is rejected", files: { "index.js": ADD_OK }, symlink: true, suite: SUITE, expect: { job: "FAILED", submission: "REJECTED", code: "ARTIFACT_INVALID" } },
  { name: "reserved directory is rejected", files: { "__relayproof__/x.js": "1" }, suite: SUITE, expect: { job: "FAILED", submission: "REJECTED", code: "ARTIFACT_INVALID" } },
  { name: "missing test suite is not the submission's fault", files: { "index.js": ADD_OK }, suite: null, expect: { job: "FAILED", submission: "RECEIVED", code: "TEST_SUITE_MISSING" } },
];

async function queue(c: Case, owner: string, agent: string) {
  const r = repo(c.name.replace(/\W+/g, "-"), c.files ?? {}, { symlink: c.symlink });
  const suite = c.suite === undefined ? SUITE : c.suite;
  const task = await prisma.task.create({
    data: {
      ownerId: owner, title: c.name, description: "e2e", requirements: "r", specificationHash: sha("r"),
      testSuiteHash: suite ? sha(suite) : null, status: "SUBMITTED",
      versions: { create: { version: 1, specification: "r", specificationHash: sha("r"), testSuite: suite, testSuiteHash: suite ? sha(suite) : null } },
    },
  });
  created.tasks.push(task.id);
  const sub = await prisma.submission.create({
    data: { taskId: task.id, agentId: agent, artifactType: "GIT_REPOSITORY", repositoryUrl: r.url, commitHash: c.commit ?? r.commit, taskVersion: 1, status: "QUEUED" },
  });
  created.subs.push(sub.id);
  const job = await prisma.verificationJob.create({ data: { submissionId: sub.id } });
  created.jobs.push(job.id);
  return { sub: sub.id, job: job.id };
}

async function waitFor(jobIds: string[], timeoutMs: number) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const open = await prisma.verificationJob.count({ where: { id: { in: jobIds }, status: { in: ["QUEUED", "RUNNING"] } } });
    if (open === 0) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("Timed out waiting for jobs");
}

function startWorker(env: Record<string, string>): ChildProcess {
  return spawn("bun", ["run", "src/runner/worker.ts"], {
    // RUNNER_E2E_DB_URL runs the worker with a restricted database role (see Docs/DEPLOYMENT.md), the way a remote runner would.
    env: { ...process.env, ...(process.env.RUNNER_E2E_DB_URL ? { DATABASE_URL: process.env.RUNNER_E2E_DB_URL } : {}), RUNNER_ALLOW_LOCAL_REPOS: "true", RUNNER_POLL_MS: "500", ...env },
    stdio: ["ignore", "pipe", "inherit"],
  });
}

let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : `  ${detail}`}`);
};

async function main() {
  const user = await prisma.user.create({ data: { email: `e2e-${Date.now()}@example.com`, displayName: "e2e" } });
  const agent = await prisma.agent.create({ data: { name: "e2e-agent", ownerId: user.id } });
  created.users.push(user.id);
  created.agents.push(agent.id);

  // Queue every case, then run one worker to completion.
  const queued: { c: Case; sub: string; job: string }[] = [];
  for (const c of cases) queued.push({ c, ...(await queue(c, user.id, agent.id)) });
  const worker = startWorker({ RUNNER_TEST_TIMEOUT_SEC: "12" });
  try {
    await waitFor(queued.map((q) => q.job), 15 * 60 * 1000);
  } finally {
    worker.kill("SIGTERM");
  }

  let firstHash: string | null = null;
  for (const { c, sub, job } of queued) {
    const j = await prisma.verificationJob.findUniqueOrThrow({ where: { id: job }, include: { result: true } });
    const s = await prisma.submission.findUniqueOrThrow({ where: { id: sub } });
    const e = c.expect;
    const got = `job=${j.status} sub=${s.status} build=${j.result?.buildStatus} test=${j.result?.testStatus} code=${j.errorCode} tests=${j.result?.testsPassed}/${j.result?.testsTotal}`;
    let ok = j.status === e.job && s.status === e.submission;
    if (e.build) ok &&= j.result?.buildStatus === e.build;
    if (e.test) ok &&= j.result?.testStatus === e.test;
    if (e.code !== undefined) ok &&= j.errorCode === e.code;
    if (e.tests) ok &&= j.result?.testsTotal === e.tests[0] && j.result?.testsPassed === e.tests[1];
    check(c.name, ok, got);
    if (c.name === "passes") firstHash = s.artifactHash;
    if (c.name === "passes again (same artifact hash)") check("identical source gives identical artifact hash", !!firstHash && s.artifactHash === firstHash, `${firstHash} vs ${s.artifactHash}`);
    if (j.result?.reportHash) {
      const artifact = await prisma.verificationArtifact.findUnique({ where: { jobId: j.id } });
      const report = artifact?.reportJson ?? "";
      if (c.name === "passes") check("report hash matches the report stored in the database", sha(report) === j.result.reportHash);
      if (c.name === "passes") check("the execution log is stored in the database", (artifact?.logText ?? "").includes("INSTALL") || (artifact?.logText ?? "").includes("TEST"), `${artifact?.logText?.length ?? 0} chars`);
      if (c.name === "passes") check("no report or log file is written to disk", !(await import("node:fs")).existsSync(path.join("data", "reports", `${j.id}.json`)) && !(await import("node:fs")).existsSync(path.join("data", "logs", `${j.id}.log`)));
      if (c.name === "passes") check("environment hash recorded", !!j.result.environmentHash);
    }
  }

  // Re-queue a pass with the sources of the first case but a changed hash on record: must be rejected as a mismatch.
  const first = queued[0]!;
  await prisma.submission.update({ where: { id: first.sub }, data: { artifactHash: "0".repeat(64), status: "QUEUED" } });
  const mismatch = await prisma.verificationJob.create({ data: { submissionId: first.sub, attempt: 3 } });
  created.jobs.push(mismatch.id);
  const w2 = startWorker({});
  try {
    await waitFor([mismatch.id], 120000);
  } finally {
    w2.kill("SIGTERM");
  }
  const m = await prisma.verificationJob.findUniqueOrThrow({ where: { id: mismatch.id } });
  check("changed source for a recorded artifact hash is rejected", m.status === "FAILED" && m.errorCode === "ARTIFACT_MISMATCH", `${m.status} ${m.errorCode}`);

  // Infrastructure failure: retried, then failed without blaming the submission.
  const infra = await queue({ name: "infra failure", files: { "index.js": ADD_OK, "package.json": PKG }, expect: { job: "", submission: "" } }, user.id, agent.id);
  const w3 = startWorker({ RUNNER_IMAGE: "relayproof-missing-image:none", RUNNER_MAX_RUNS: "2", RUNNER_RETRY_BACKOFF_SEC: "1" });
  try {
    await waitFor([infra.job], 180000);
  } finally {
    w3.kill("SIGTERM");
  }
  const ij = await prisma.verificationJob.findUniqueOrThrow({ where: { id: infra.job } });
  const is = await prisma.submission.findUniqueOrThrow({ where: { id: infra.sub } });
  check("infrastructure error is retried then failed", ij.status === "FAILED" && ij.errorCode === "INFRASTRUCTURE_ERROR" && ij.runCount === 2, `${ij.status} ${ij.errorCode} runs=${ij.runCount}`);
  check("infrastructure error does not fail the submission", is.status === "RECEIVED", is.status);
}

async function cleanup() {
  await prisma.verificationArtifact.deleteMany({ where: { jobId: { in: created.jobs } } });
  await prisma.verificationResult.deleteMany({ where: { verificationJobId: { in: created.jobs } } });
  await prisma.verificationJob.deleteMany({ where: { id: { in: created.jobs } } });
  await prisma.submission.deleteMany({ where: { id: { in: created.subs } } });
  await prisma.taskVersion.deleteMany({ where: { taskId: { in: created.tasks } } });
  await prisma.task.deleteMany({ where: { id: { in: created.tasks } } });
  await prisma.agent.deleteMany({ where: { id: { in: created.agents } } });
  await prisma.user.deleteMany({ where: { id: { in: created.users } } });
  rmSync(root, { recursive: true, force: true });
  await prisma.$disconnect();
}

main()
  .catch((error) => {
    failures += 1;
    console.error(error);
  })
  .finally(async () => {
    await cleanup();
    console.log(failures === 0 ? "\nAll runner checks passed." : `\n${failures} check(s) failed.`);
    process.exit(failures === 0 ? 0 : 1);
  });
