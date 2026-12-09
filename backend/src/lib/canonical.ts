import { createHash } from "node:crypto";

export const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

// JSON with keys sorted at every level and no whitespace, so the same data always hashes to the same value.
// Properties whose value is undefined are omitted, like JSON.stringify does.
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v === undefined ? null : v)).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
