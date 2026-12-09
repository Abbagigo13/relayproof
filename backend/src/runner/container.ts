import { spawn } from "node:child_process";
import { runnerConfig } from "./config.js";
import { LogSink, run } from "./util.js";

export interface StepOptions {
  jobId: string;
  step: string;
  hostDir: string; // mounted at /work
  command: string;
  network: boolean;
  readOnlySource?: boolean;
  timeoutSec: number;
  log: LogSink;
}

export interface StepResult {
  exitCode: number | null;
  timedOut: boolean;
  oomKilled: boolean;
  durationMs: number;
  output: string;
}

export async function ensureImage(): Promise<string> {
  let inspect = await run("docker", ["image", "inspect", "-f", "{{.Id}}", runnerConfig.image], { timeoutMs: 20000 }).catch(() => null);
  if (!inspect || inspect.code !== 0) {
    const pull = await run("docker", ["pull", "-q", runnerConfig.image], { timeoutMs: 300000 });
    if (pull.code !== 0) throw new Error(`Could not pull ${runnerConfig.image}: ${pull.stderr.trim().slice(0, 200)}`);
    inspect = await run("docker", ["image", "inspect", "-f", "{{.Id}}", runnerConfig.image], { timeoutMs: 20000 });
  }
  if (inspect.code !== 0) throw new Error("Could not inspect the runner image.");
  return inspect.stdout.trim();
}

// One disposable, unprivileged container per step. The submitted code never sees the host,
// the database, signing keys or the Docker socket. Only the artifact directory is mounted.
export async function runStep(opts: StepOptions): Promise<StepResult> {
  const name = `rp-${opts.jobId.slice(0, 8)}-${opts.step}-${Date.now().toString(36)}`;
  const limits = runnerConfig;
  const args = [
    "run",
    "--name", name,
    "--user", "1000:1000",
    "--network", opts.network ? "bridge" : "none",
    "--read-only",
    "--tmpfs", "/tmp:rw,nosuid,size=512m",
    "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges",
    "--pids-limit", String(limits.pidsLimit),
    "--memory", `${limits.memoryMb}m`,
    "--memory-swap", `${limits.memoryMb}m`,
    "--cpus", String(limits.cpus),
    "--ulimit", `nofile=1024:1024`,
    "--ulimit", `fsize=${limits.maxFileBytes}:${limits.maxFileBytes}`,
    "-v", `${opts.hostDir}:/work${opts.readOnlySource ? ":ro" : ""}`,
    "-w", "/work",
    "-e", "HOME=/tmp",
    "-e", "CI=true",
    "-e", "npm_config_cache=/tmp/.npm",
    "-e", "NO_COLOR=1",
    limits.image,
    "sh", "-c", opts.command,
  ];

  const started = Date.now();
  let output = "";
  let timedOut = false;

  const exitCode = await new Promise<number | null>((resolve, reject) => {
    const child = spawn("docker", args, { stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => {
      timedOut = true;
      void run("docker", ["kill", name], { timeoutMs: 15000 }).catch(() => undefined);
    }, opts.timeoutSec * 1000);
    const onData = (d: Buffer) => {
      const text = d.toString("utf8");
      if (output.length < 64 * 1024) output += text;
      opts.log.write(text);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });

  const state = await run("docker", ["inspect", "-f", "{{.State.OOMKilled}}", name], { timeoutMs: 15000 }).catch(() => null);
  const oomKilled = state?.stdout.trim() === "true";
  await run("docker", ["rm", "-f", name], { timeoutMs: 30000 }).catch(() => undefined);

  return { exitCode, timedOut, oomKilled, durationMs: Date.now() - started, output };
}

// Files written by the container belong to a mapped sub-user, so a root container removes them.
export async function removeWorkDir(jobDir: string): Promise<void> {
  await run(
    "docker",
    ["run", "--rm", "--network", "none", "--user", "0:0", "-v", `${jobDir}:/w`, runnerConfig.image, "sh", "-c", "rm -rf /w/* /w/.[!.]* /w/..?* 2>/dev/null; true"],
    { timeoutMs: 60000 },
  ).catch(() => undefined);
  const { rm } = await import("node:fs/promises");
  await rm(jobDir, { recursive: true, force: true }).catch(() => undefined);
}
