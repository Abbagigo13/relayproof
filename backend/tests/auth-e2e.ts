// Wallet sign-in checks against the real app and database (no network port needed).
//   ADMIN_WALLETS=0x70997970C51812dc3A010C7d01b50e0d17dc79C8 bun run tests/auth-e2e.ts
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/config/db.js";

const ADMIN = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"); // public anvil test key
let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures++;
};

if (process.env.ADMIN_WALLETS?.toLowerCase() !== ADMIN.address.toLowerCase()) {
  console.error(`Run with ADMIN_WALLETS=${ADMIN.address}`);
  process.exit(2);
}

const app = await buildApp();
const post = (url: string, payload: unknown, token?: string) =>
  app.inject({ method: "POST", url, payload: payload as object, headers: token ? { authorization: `Bearer ${token}` } : {} });
const json = (r: { body: string }) => JSON.parse(r.body);

async function signIn(account: ReturnType<typeof privateKeyToAccount>, addressText = account.address) {
  const n = json(await post("/api/auth/nonce", { address: addressText }));
  const signature = await account.signMessage({ message: n.data.message });
  const v = await post("/api/auth/verify", { nonce: n.data.nonce, signature });
  return { n, v, body: json(v) };
}

const created: string[] = [];
try {
  const alice = privateKeyToAccount(generatePrivateKey());
  const first = await signIn(alice);
  check("sign-in with a signed message creates a session", first.v.statusCode === 200 && first.body.data.token?.startsWith("rps_"));
  created.push(first.body.data.user.id);
  check("the message names the wallet, a nonce and an expiry", first.n.data.message.includes(alice.address) && first.n.data.message.includes(first.n.data.nonce) && first.n.data.message.includes("Expires:"));
  check("the account is the wallet, no email needed", first.body.data.user.walletAddress === alice.address.toLowerCase() && !("email" in first.body.data.user));
  check("a normal wallet is not an admin", first.body.data.user.role === "USER");

  const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { authorization: `Bearer ${first.body.data.token}` } });
  check("the session token works", me.statusCode === 200 && json(me).data.user.id === first.body.data.user.id);

  const again = await signIn(alice, alice.address.toLowerCase());
  check("the same wallet signs back in to the same account (any address casing)", again.body.data.user.id === first.body.data.user.id);

  const replay = await post("/api/auth/verify", { nonce: first.n.data.nonce, signature: await alice.signMessage({ message: first.n.data.message }) });
  check("a used challenge cannot be replayed", replay.statusCode === 401 && json(replay).error.code === "INVALID_CHALLENGE");

  const bob = privateKeyToAccount(generatePrivateKey());
  const n2 = json(await post("/api/auth/nonce", { address: alice.address }));
  const forged = await post("/api/auth/verify", { nonce: n2.data.nonce, signature: await bob.signMessage({ message: n2.data.message }) });
  check("another wallet cannot sign in as alice", forged.statusCode === 401 && json(forged).error.code === "INVALID_SIGNATURE");
  const afterForged = await post("/api/auth/verify", { nonce: n2.data.nonce, signature: await alice.signMessage({ message: n2.data.message }) });
  check("a failed attempt burns the challenge", afterForged.statusCode === 401);

  const n3 = json(await post("/api/auth/nonce", { address: alice.address }));
  const tampered = await post("/api/auth/verify", { nonce: n3.data.nonce, signature: await alice.signMessage({ message: n3.data.message + " " }) });
  check("a signature over different text is rejected", tampered.statusCode === 401);

  const n4 = json(await post("/api/auth/nonce", { address: alice.address }));
  await prisma.authChallenge.update({ where: { nonce: n4.data.nonce }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const late = await post("/api/auth/verify", { nonce: n4.data.nonce, signature: await alice.signMessage({ message: n4.data.message }) });
  check("an expired challenge is rejected", late.statusCode === 401 && json(late).error.code === "INVALID_CHALLENGE");

  check("a bad address is rejected", (await post("/api/auth/nonce", { address: "0x123" })).statusCode === 400);
  check("a malformed signature is rejected", (await post("/api/auth/verify", { nonce: "a".repeat(32), signature: "0x12" })).statusCode === 400);

  const admin = await signIn(ADMIN);
  created.push(admin.body.data.user.id);
  check("a wallet listed in ADMIN_WALLETS becomes admin", admin.body.data.user.role === "ADMIN");

  const reg = await post("/api/auth/register", { email: "a@b.co", password: "x".repeat(12), displayName: "A" });
  check("email registration no longer exists", reg.statusCode >= 400);
  check("email login no longer exists", (await post("/api/auth/login", { email: "a@b.co", password: "x" })).statusCode >= 400);

  const out = await post("/api/auth/logout", {}, first.body.data.token);
  const after = await app.inject({ method: "GET", url: "/api/auth/me", headers: { authorization: `Bearer ${first.body.data.token}` } });
  check("sign out ends the session", out.statusCode === 200 && after.statusCode === 401);

  check("a protected route needs the token", (await app.inject({ method: "GET", url: "/api/tasks" })).statusCode === 401);

  // Last: nobody can flood the challenge endpoint (30 requests per 15 minutes per address of the caller).
  let limited = false;
  for (let i = 0; i < 40 && !limited; i++) limited = (await post("/api/auth/nonce", { address: alice.address })).statusCode === 429;
  check("requesting challenges is rate limited", limited);
} finally {
  await prisma.authChallenge.deleteMany({});
  await prisma.session.deleteMany({ where: { userId: { in: created } } });
  await prisma.user.deleteMany({ where: { id: { in: created } } });
  await app.close();
  await prisma.$disconnect();
}
console.log(failures === 0 ? "\nAll wallet sign-in checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
