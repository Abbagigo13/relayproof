import "dotenv/config";
import path from "node:path";

const int = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
};

export const RUNNER_VERSION = "relayproof-runner/0.1.0";
export const TREE_HASH_ALGORITHM = "RP-TREE-SHA256-v1";

export const runnerConfig = {
  // Pin this to an image digest in production so the environment hash is stable.
  image: process.env.RUNNER_IMAGE ?? "node:22-alpine",
  workDir: path.resolve(process.env.RUNNER_WORK_DIR ?? ".runner-work"),
  dataDir: path.resolve(process.env.RUNNER_DATA_DIR ?? "data"),

  // Resource limits for every container step.
  memoryMb: int("RUNNER_MEMORY_MB", 512),
  cpus: int("RUNNER_CPUS", 1),
  pidsLimit: int("RUNNER_PIDS_LIMIT", 256),
  maxFileBytes: int("RUNNER_MAX_FILE_BYTES", 100 * 1024 * 1024),

  fetchTimeoutSec: int("RUNNER_FETCH_TIMEOUT_SEC", 90),
  installTimeoutSec: int("RUNNER_INSTALL_TIMEOUT_SEC", 180),
  buildTimeoutSec: int("RUNNER_BUILD_TIMEOUT_SEC", 120),
  testTimeoutSec: int("RUNNER_TEST_TIMEOUT_SEC", 120),

  // Artifact limits, checked before anything runs.
  maxFiles: int("RUNNER_MAX_FILES", 5000),
  maxTreeBytes: int("RUNNER_MAX_TREE_BYTES", 50 * 1024 * 1024),
  maxLogBytes: int("RUNNER_MAX_LOG_BYTES", 256 * 1024),

  // A job that hits an infrastructure error is retried up to this many runs.
  maxRuns: int("RUNNER_MAX_RUNS", 3),
  retryBackoffSec: int("RUNNER_RETRY_BACKOFF_SEC", 30),
  leaseSec: int("RUNNER_LEASE_SEC", 900),
  pollMs: int("RUNNER_POLL_MS", 2000),

  // Development and tests only: allow file:// repositories. Never honoured in production.
  allowLocalRepos: process.env.RUNNER_ALLOW_LOCAL_REPOS === "true" && process.env.NODE_ENV !== "production",
} as const;

export const TEST_FILE = "acceptance.test.mjs";
export const TEST_DIR = "__relayproof__";
