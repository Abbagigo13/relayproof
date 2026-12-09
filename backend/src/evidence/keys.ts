import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

// The evaluator signing key lives in its own file, read only by the issuer process.
// The runner and the API never load it. In production use a KMS or HSM instead of a file.
export const keyFile = () => path.resolve(process.env.EVALUATOR_KEY_FILE ?? ".keys/evaluator.key");

export function loadSigningAccount(): { account: PrivateKeyAccount; created: boolean } {
  // A secret manager can provide the key as an environment variable instead of a file. It is never logged.
  const fromEnv = process.env.EVALUATOR_PRIVATE_KEY?.trim();
  if (fromEnv) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(fromEnv)) throw new Error("EVALUATOR_PRIVATE_KEY is not a 32-byte hex private key.");
    return { account: privateKeyToAccount(fromEnv as `0x${string}`), created: false };
  }
  const file = keyFile();
  if (existsSync(file)) {
    const raw = readFileSync(file, "utf8").trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(raw)) throw new Error(`The key file ${file} does not contain a 32-byte hex private key.`);
    return { account: privateKeyToAccount(raw as `0x${string}`), created: false };
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(`No evaluator key at ${file}. Keys are never generated automatically in production.`);
  }
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const key = generatePrivateKey();
  writeFileSync(file, `${key}\n`, { mode: 0o600, flag: "wx" });
  chmodSync(file, 0o600);
  return { account: privateKeyToAccount(key), created: true };
}
