import { createReadStream } from "node:fs";
import { lstat, mkdir, readdir, rm } from "node:fs/promises";
import { lookup } from "node:dns/promises";
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import path from "node:path";
import { TEST_DIR, runnerConfig, TREE_HASH_ALGORITHM } from "./config.js";
import { ArtifactError, run, sha256 } from "./util.js";

function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  const ip = mapped ? mapped[1]! : address;
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  const lower = ip.toLowerCase();
  return lower === "::1" || lower === "::" || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe8") || lower.startsWith("fe9") || lower.startsWith("fea") || lower.startsWith("feb");
}

// The runner fetches user-supplied URLs, so it must never reach internal services.
async function assertPublicHttps(repositoryUrl: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(repositoryUrl);
  } catch {
    throw new ArtifactError("ARTIFACT_INVALID", "The repository URL is not valid.");
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new ArtifactError("ARTIFACT_INVALID", "Only https repository URLs without credentials are allowed.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (addresses.length === 0) throw new Error(`Could not resolve ${host}`); // infrastructure or DNS problem, retried
  if (addresses.some((a) => isPrivateAddress(a.address))) {
    throw new ArtifactError("ARTIFACT_INVALID", "The repository host resolves to a private network address.");
  }
}

const NOT_FOUND = /couldn't find remote ref|not our ref|repository not found|not found|could not read username|authentication failed|terminal prompts disabled|invalid object|bad object/i;

export async function fetchGitArtifact(repositoryUrl: string, commit: string, dest: string): Promise<void> {
  const local = runnerConfig.allowLocalRepos && repositoryUrl.startsWith("file://");
  if (!local) await assertPublicHttps(repositoryUrl);

  await mkdir(dest, { recursive: true });
  const env = {
    PATH: process.env.PATH,
    HOME: dest,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
  };
  const git = (args: string[]) =>
    run(
      "git",
      [
        "-c", "core.hooksPath=/dev/null",
        "-c", `protocol.allow=never`,
        "-c", `protocol.https.allow=always`,
        "-c", `protocol.file.allow=${local ? "always" : "never"}`,
        "-c", "submodule.recurse=false",
        ...args,
      ],
      { cwd: dest, env, timeoutMs: runnerConfig.fetchTimeoutSec * 1000 },
    );

  const init = await git(["init", "-q"]);
  if (init.code !== 0) throw new Error(`git init failed: ${init.stderr.trim()}`);

  const fetch = await git(["fetch", "-q", "--depth", "1", "--no-tags", "--no-recurse-submodules", repositoryUrl, commit]);
  if (fetch.timedOut) throw new Error("Fetching the repository timed out.");
  if (fetch.code !== 0) {
    if (NOT_FOUND.test(fetch.stderr)) {
      throw new ArtifactError("ARTIFACT_UNAVAILABLE", "The commit could not be fetched. Check that the repository is public and the commit exists.");
    }
    throw new Error(`git fetch failed: ${fetch.stderr.trim().slice(0, 300)}`);
  }

  const head = await git(["rev-parse", "FETCH_HEAD"]);
  if (head.code !== 0 || head.stdout.trim().toLowerCase() !== commit.toLowerCase()) {
    throw new ArtifactError("ARTIFACT_INVALID", "The fetched commit does not match the submitted commit hash.");
  }

  const checkout = await git(["checkout", "-q", "--detach", "FETCH_HEAD"]);
  if (checkout.code !== 0) throw new Error(`git checkout failed: ${checkout.stderr.trim().slice(0, 300)}`);

  // Containers never see repository history or configuration.
  await rm(path.join(dest, ".git"), { recursive: true, force: true });
}

interface Entry {
  rel: string;
  abs: string;
  mode: string;
  size: number;
}

async function walk(root: string, dir: string, out: Entry[], totals: { bytes: number }): Promise<void> {
  for (const name of await readdir(dir)) {
    const abs = path.join(dir, name);
    const rel = path.relative(root, abs).split(path.sep).join("/");
    if (rel === TEST_DIR || rel.startsWith(`${TEST_DIR}/`)) {
      throw new ArtifactError("ARTIFACT_INVALID", `The artifact must not contain a ${TEST_DIR} directory.`);
    }
    if (rel.includes("\n")) throw new ArtifactError("ARTIFACT_INVALID", "File names with line breaks are not allowed.");
    const info = await lstat(abs);
    if (info.isSymbolicLink()) throw new ArtifactError("ARTIFACT_INVALID", `Symbolic links are not allowed (${rel}).`);
    if (info.isDirectory()) {
      await walk(root, abs, out, totals);
    } else if (info.isFile()) {
      totals.bytes += info.size;
      if (out.length + 1 > runnerConfig.maxFiles) throw new ArtifactError("ARTIFACT_INVALID", `The artifact has more than ${runnerConfig.maxFiles} files.`);
      if (totals.bytes > runnerConfig.maxTreeBytes) throw new ArtifactError("ARTIFACT_INVALID", "The artifact is larger than the size limit.");
      out.push({ rel, abs, mode: info.mode & 0o100 ? "755" : "644", size: info.size });
    } else {
      throw new ArtifactError("ARTIFACT_INVALID", `Unsupported file type (${rel}).`);
    }
  }
}

function hashFile(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(file).on("data", (d) => hash.update(d)).on("error", reject).on("end", () => resolve(hash.digest("hex")));
  });
}

export interface TreeHash {
  algorithm: string;
  artifactHash: string;
  fileCount: number;
  totalBytes: number;
}

// RP-TREE-SHA256-v1. Files are sorted by UTF-8 path bytes. Each line of the manifest is
// "<mode> <sha256 of content> <path>\n", where mode is 755 if the owner-execute bit is set, otherwise 644.
// The artifact hash is the SHA-256 of the manifest. Directories, timestamps and ownership are ignored.
export async function hashTree(root: string): Promise<TreeHash> {
  const entries: Entry[] = [];
  const totals = { bytes: 0 };
  await walk(root, root, entries, totals);
  entries.sort((a, b) => Buffer.compare(Buffer.from(a.rel, "utf8"), Buffer.from(b.rel, "utf8")));
  const lines: string[] = [];
  for (const entry of entries) lines.push(`${entry.mode} ${await hashFile(entry.abs)} ${entry.rel}\n`);
  return { algorithm: TREE_HASH_ALGORITHM, artifactHash: sha256(lines.join("")), fileCount: entries.length, totalBytes: totals.bytes };
}
