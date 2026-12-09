import { spawn } from "node:child_process";

export class ArtifactError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

// The job cannot be verified for a reason that is not the submission's fault and will not fix itself.
export class UnverifiableError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export { sha256, stableStringify } from "../lib/canonical.js";

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

// Runs a host command with a hard timeout and capped output. Never passes a shell.
export function run(
  cmd: string,
  args: string[],
  opts: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs: number; maxOutput?: number },
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const max = opts.maxOutput ?? 64 * 1024;
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, opts.timeoutMs);
    child.stdout.on("data", (d: Buffer) => {
      if (stdout.length < max) stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d: Buffer) => {
      if (stderr.length < max) stderr += d.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

// Collects step output up to a byte limit, then stops and marks the log as truncated.
export class LogSink {
  private chunks: string[] = [];
  private bytes = 0;
  truncated = false;
  constructor(private limit: number) {}

  write(text: string) {
    if (this.truncated) return;
    const remaining = this.limit - this.bytes;
    if (Buffer.byteLength(text) <= remaining) {
      this.chunks.push(text);
      this.bytes += Buffer.byteLength(text);
    } else {
      this.chunks.push(text.slice(0, Math.max(0, remaining)));
      this.chunks.push("\n[log truncated]\n");
      this.truncated = true;
    }
  }

  section(title: string) {
    this.write(`\n===== ${title} =====\n`);
  }

  toString() {
    return this.chunks.join("");
  }
}
