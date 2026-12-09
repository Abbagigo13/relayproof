// End-to-end check of the dashboard's onchain code against the real contract on a local anvil chain.
//
// It drives src/dashboard/escrow/chain.ts (the code the browser runs) through a fake browser wallet
// that forwards to anvil, using the real RelayProofEscrow bytecode and a pack signed by the same
// TypeScript code the issuer uses. Funding, accepting, claiming and cancelling are all exercised.
//
//   bun run tests/onchain-e2e.ts      (needs anvil and forge, run from relayproof/backend)
//
// All keys are anvil's public test keys. Nothing here touches a real chain.
import { spawn, execFileSync } from "node:child_process";
import path from "node:path";
import { createPublicClient, http, parseUnits, erc20Abi, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { buildMessage, onchainTaskId as offchainDerive, typedDataFor, type RunnerReport, type Settlement } from "../src/evidence/proofpack.js";
import { taskCreatedEvent } from "../../src/dashboard/escrow/abi.ts";
import { approveExact, sha256Hex, claim, connect, explain, fundTask, onchainTaskId, readTask, runAction } from "../../src/dashboard/escrow/chain.ts";

const SANDBOX_ROOT = path.resolve(import.meta.dir, "../../.."); // the project that holds contracts/out
const PORT = 8546;
const RPC = `http://127.0.0.1:${PORT}`;
const KEYS = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80", // 0 deployer and owner
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d", // 1 evaluator
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a", // 2 funder
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6", // 3 agent
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a", // 4 stranger
] as const;
const accounts = KEYS.map((k) => privateKeyToAccount(k));

let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures++;
};

const rpc = async (method: string, params: unknown[] = []) => {
  const res = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const body = (await res.json()) as { result?: unknown; error?: { message: string; code: number; data?: unknown } };
  if (body.error) throw Object.assign(new Error(body.error.message), { code: body.error.code, data: body.error.data });
  return body.result;
};

let active = accounts[2].address as string;
(globalThis as unknown as { window: unknown }).window = {
  ethereum: {
    request: async ({ method, params }: { method: string; params?: unknown[] }) => {
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [active];
      return rpc(method, params ?? []);
    },
  },
};

const create = (target: string, args: string[]) => {
  const out = execFileSync(
    "forge",
    ["create", target, "--rpc-url", RPC, "--private-key", KEYS[0], "--broadcast", "--json", ...(args.length ? ["--constructor-args", ...args] : [])],
    { cwd: SANDBOX_ROOT, encoding: "utf8" },
  );
  return (JSON.parse(out.slice(out.indexOf("{"))) as { deployedTo: string }).deployedTo as Hex;
};

const anvil = spawn("anvil", ["--port", String(PORT), "--silent"], { stdio: "ignore" });
try {
  for (let i = 0; i < 50; i++) {
    try { await rpc("eth_chainId"); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  const chainId = Number(BigInt((await rpc("eth_chainId")) as string));

  const usdc = create("contracts/test/RelayProofEscrow.Base.t.sol:MockUSDC", []);
  const agentIdNft = create("contracts/test/RelayProofEscrow.Base.t.sol:MockAgentId", []);
  const escrow = create("contracts/RelayProofEscrow.sol:RelayProofEscrow", [usdc, agentIdNft, accounts[1].address, accounts[0].address]);
  const send = (to: string, sig: string, ...args: string[]) =>
    execFileSync("cast", ["send", to, sig, ...args, "--rpc-url", RPC, "--private-key", KEYS[0]], { cwd: SANDBOX_ROOT, encoding: "utf8" });
  send(usdc, "mint(address,uint256)", accounts[2].address, parseUnits("1000", 18).toString());
  send(agentIdNft, "mint(address)", accounts[3].address);

  const pub = createPublicClient({ transport: http(RPC) });
  const balance = (who: string) => pub.readContract({ address: usdc, abi: erc20Abi, functionName: "balanceOf", args: [who as Hex] });

  const asFunder = () => { active = accounts[2].address; return connect(chainId); };
  const asAgent = () => { active = accounts[3].address; return connect(chainId); };
  const asStranger = () => { active = accounts[4].address; return connect(chainId); };

  // ---- a funded, accepted, verified, claimed task ----
  const taskUuid = "9d2f6c1e-4b7a-4a39-8c55-1f0e2b7d3a64";
  const spec = "b".repeat(64);
  const tests = "c".repeat(64);
  const reward = parseUnits("25", 18);
  const now = Math.floor(Date.now() / 1000);

  const funder = await asFunder();
  const fundSteps: string[] = [];
  await fundTask(funder, { escrow, taskUuid, specificationHash: spec, testSuiteHash: tests, reward, deadline: BigInt(now + 7 * 86400), workWindow: 48 * 3600 }, (m) => fundSteps.push(m));
  check("fundTask approves then creates", fundSteps.length === 2, fundSteps.join(" | "));
  const allowanceLeft = await pub.readContract({ address: usdc, abi: erc20Abi, functionName: "allowance", args: [accounts[2].address, escrow] });
  check("approval was exact, not unlimited, and fully used", allowanceLeft === 0n, String(allowanceLeft));
  check("escrow holds the reward", (await balance(escrow)) === reward);

  const id = await onchainTaskId(funder, escrow, accounts[2].address, taskUuid);
  check("task id matches the backend derivation", id === offchainDerive(accounts[2].address, taskUuid));
  check("task is Open", (await readTask(funder, escrow, id)).state === 1);
  // The public task board finds tasks through this exact event query.
  const logs = await pub.getLogs({ address: escrow, event: taskCreatedEvent, fromBlock: 0n, toBlock: await pub.getBlockNumber() });
  check("the board's TaskCreated scan finds the funded task", logs.some((l) => l.args.taskId === id));

  try { await fundTask(funder, { escrow, taskUuid, specificationHash: spec, testSuiteHash: tests, reward, deadline: BigInt(now + 7 * 86400), workWindow: 48 * 3600 }, () => {}); check("funding the same task twice is rejected", false); }
  catch (e) { check("funding the same task twice is rejected", /InvalidState/.test(explain(e)), explain(e)); }

  try { await runAction(await asStranger(), escrow, "acceptTask", id); check("accept without an Agent ID is rejected", false); }
  catch (e) { check("accept without an Agent ID is rejected", /AgentIdRequired/.test(explain(e)), explain(e)); }

  const agent = await asAgent();
  await runAction(agent, escrow, "acceptTask", id);
  const accepted = await readTask(agent, escrow, id);
  check("agent accepted", accepted.state === 2 && accepted.agent.toLowerCase() === accounts[3].address.toLowerCase());

  const settlement: Settlement = { chainId, contract: escrow, funder: accounts[2].address, onchainTaskId: id, agent: accounts[3].address };
  const report = {
    taskId: taskUuid,
    artifact: { hash: "a".repeat(64) },
    commitments: { specificationHash: spec, testSuiteHash: tests },
    result: { buildStatus: "PASSED", testStatus: "PASSED", exitCode: 0, tests: { total: 2, passed: 2, failed: 0 }, summary: "ok", timedOut: false },
  } as unknown as RunnerReport;
  const issuedAt = new Date((now - 5) * 1000);
  const message = buildMessage("c1a4f0b2-7e63-4d18-9a2b-5e8d3c7f1a09", issuedAt, report, "d".repeat(64), settlement);
  const signature = await accounts[1].signTypedData(typedDataFor({ name: "RelayProof", version: "1", chainId, verifyingContract: escrow }, message));

  try { await claim(await asStranger(), escrow, message as never, signature); check("a different wallet cannot claim", false); }
  catch (e) { check("a different wallet cannot claim", /NotAgent/.test(explain(e)), explain(e)); }

  const before = await balance(accounts[3].address);
  const claimAgent = await asAgent();
  await claim(claimAgent, escrow, message as never, signature);
  check("claim paid the agent the full reward", (await balance(accounts[3].address)) - before === reward);
  check("task is Paid and escrow is empty", (await readTask(claimAgent, escrow, id)).state === 3 && (await balance(escrow)) === 0n);

  try { await claim(claimAgent, escrow, message as never, signature); check("a second claim is rejected", false); }
  catch (e) { check("a second claim is rejected", /InvalidState|ProofPackAlreadyUsed/.test(explain(e)), explain(e)); }

  // ---- a task that is cancelled before anyone accepts ----
  const second = "11111111-2222-4333-8444-555555555555";
  const f2 = await asFunder();
  const startBalance = await balance(accounts[2].address);
  await fundTask(f2, { escrow, taskUuid: second, specificationHash: spec, testSuiteHash: tests, reward, deadline: BigInt(now + 7 * 86400), workWindow: 3600 }, () => {});
  const id2 = await onchainTaskId(f2, escrow, accounts[2].address, second);
  await runAction(f2, escrow, "cancelTask", id2);
  check("cancel returns the full reward to the funder", (await balance(accounts[2].address)) === startBalance && (await readTask(f2, escrow, id2)).state === 4);

  try { await runAction(await asStranger(), escrow, "cancelTask", id2); check("a cancelled task cannot be cancelled by anyone", false); }
  catch (e) { check("a cancelled task cannot be cancelled again", /InvalidState|NotFunder/.test(explain(e)), explain(e)); }

  // Bulk funding, as the board's "Fund open tasks" does: one exact approval for the total, then one createTask each.
  {
    const f3 = await asFunder();
    const each = parseUnits("0.1", 18);
    const before = await balance(escrow);
    await approveExact(f3, escrow, each * 3n);
    for (let i = 0; i < 3; i++) {
      const u = crypto.randomUUID();
      await fundTask(f3, { escrow, taskUuid: u, specificationHash: await sha256Hex("s" + u), testSuiteHash: await sha256Hex("t" + u), reward: each, deadline: BigInt(now + 7 * 86400), workWindow: 3600 }, () => {});
    }
    check("bulk funding escrows exactly the total", (await balance(escrow)) - before === each * 3n);
    const left = await pub.readContract({ address: usdc, abi: erc20Abi, functionName: "allowance", args: [accounts[2].address, escrow] });
    check("bulk approval was fully used", left === 0n);
  }

  // ---- the wallet must be on the task's chain ----
  try { await connect(chainId + 1); check("a wallet on the wrong chain is refused", false); }
  catch (e) { check("a wallet on the wrong chain is refused", /chain/i.test(explain(e)), explain(e)); }
} finally {
  anvil.kill();
}

console.log(failures === 0 ? "\nAll onchain checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
