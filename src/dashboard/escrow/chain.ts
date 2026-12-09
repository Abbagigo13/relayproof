import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  custom,
  defineChain,
  erc20Abi,
  getAddress,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem'
import { escrowAbi } from './abi'

// Everything here talks to the user's own browser wallet. No RPC endpoint or chain is configured in
// the app: the chain comes from the task's escrow link and the wallet decides how to reach it.

export interface Session {
  account: Address
  chainId: number
  publicClient: PublicClient
  walletClient: WalletClient
}

interface Eip1193 {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>
}

function provider(): Eip1193 {
  const eth = (window as unknown as { ethereum?: Eip1193 }).ethereum
  if (!eth) throw new Error('No browser wallet found. Install or unlock a wallet extension and try again.')
  return eth
}

export function uuidToBytes32(uuid: string): Hex {
  const hex = uuid.replace(/-/g, '').toLowerCase()
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error('Invalid task id.')
  return `0x${'0'.repeat(32)}${hex}`
}

export const toBytes32 = (sha256Hex: string): Hex => `0x${sha256Hex.toLowerCase()}`

export function parseAddress(value: string, label: string): Address {
  try {
    return getAddress(value.trim().toLowerCase())
  } catch {
    throw new Error(`${label} is not a valid address.`)
  }
}

export async function connect(chainId: number): Promise<Session> {
  const eth = provider()
  const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as string[]
  if (!accounts.length) throw new Error('The wallet did not share an account.')
  const current = Number(BigInt((await eth.request({ method: 'eth_chainId' })) as string))
  if (current !== chainId) {
    try {
      await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: `0x${chainId.toString(16)}` }] })
    } catch {
      throw new Error(`Switch your wallet to chain ${chainId} (add the network in the wallet if it is missing) and try again.`)
    }
  }
  const now = Number(BigInt((await eth.request({ method: 'eth_chainId' })) as string))
  if (now !== chainId) throw new Error(`Your wallet is on chain ${now}, but this task uses chain ${chainId}.`)
  const chain = defineChain({
    id: chainId,
    name: `Chain ${chainId}`,
    nativeCurrency: { name: 'Native token', symbol: 'GAS', decimals: 18 },
    rpcUrls: { default: { http: [] } },
  })
  const account = getAddress(accounts[0])
  return {
    account,
    chainId,
    publicClient: createPublicClient({ chain, transport: custom(eth) }) as PublicClient,
    walletClient: createWalletClient({ account, chain, transport: custom(eth) }),
  }
}

export function explain(err: unknown): string {
  if (err instanceof BaseError) {
    const revert = err.walk((e) => e instanceof ContractFunctionRevertedError)
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName
      return name ? `The contract rejected this: ${name}.` : revert.shortMessage
    }
    return err.shortMessage
  }
  return err instanceof Error ? err.message : 'Something went wrong.'
}

async function wait(s: Session, hash: Hex): Promise<Hex> {
  const receipt = await s.publicClient.waitForTransactionReceipt({ hash })
  if (receipt.status !== 'success') throw new Error('The transaction was mined but reverted.')
  return hash
}

export interface OnchainTask {
  funder: Address
  agent: Address
  reward: bigint
  deadline: bigint
  state: number
  specificationHash: Hex
  testSuiteHash: Hex
  evaluator: Address
  workWindow: number
  acceptedAt: bigint
}

export async function onchainTaskId(s: Session, escrow: Address, funder: Address, taskUuid: string): Promise<Hex> {
  return s.publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: 'taskIdFor', args: [funder, uuidToBytes32(taskUuid)] })
}

export async function readTask(s: Session, escrow: Address, id: Hex): Promise<OnchainTask> {
  const [funder, agent, reward, deadline, state, specificationHash, testSuiteHash, evaluator, workWindow, acceptedAt] =
    await s.publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: 'tasks', args: [id] })
  return { funder, agent, reward, deadline, state, specificationHash, testSuiteHash, evaluator, workWindow, acceptedAt }
}

export async function tokenInfo(s: Session, escrow: Address) {
  const token = await s.publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: 'usdc' })
  const [decimals, symbol] = await Promise.all([
    s.publicClient.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' }),
    s.publicClient.readContract({ address: token, abi: erc20Abi, functionName: 'symbol' }),
  ])
  return { token, decimals, symbol }
}

export interface FundInput {
  escrow: Address
  taskUuid: string
  specificationHash: string
  testSuiteHash: string
  reward: bigint
  deadline: bigint
  workWindow: number
}

// Approves exactly the reward (never an unlimited amount), then creates the escrow task.
export async function fundTask(s: Session, input: FundInput, progress: (message: string) => void): Promise<{ createHash: Hex }> {
  const { token } = await tokenInfo(s, input.escrow)
  const allowance = await s.publicClient.readContract({ address: token, abi: erc20Abi, functionName: 'allowance', args: [s.account, input.escrow] })
  if (allowance < input.reward) {
    progress('Approve the exact reward amount in your wallet…')
    const { request } = await s.publicClient.simulateContract({ account: s.account, address: token, abi: erc20Abi, functionName: 'approve', args: [input.escrow, input.reward] })
    await wait(s, await s.walletClient.writeContract(request))
  }
  progress('Confirm the task creation in your wallet…')
  const { request } = await s.publicClient.simulateContract({
    account: s.account,
    address: input.escrow,
    abi: escrowAbi,
    functionName: 'createTask',
    args: [uuidToBytes32(input.taskUuid), toBytes32(input.specificationHash), toBytes32(input.testSuiteHash), input.reward, input.deadline, input.workWindow],
  })
  const createHash = await wait(s, await s.walletClient.writeContract(request))
  return { createHash }
}

export type SimpleAction = 'acceptTask' | 'cancelTask' | 'refund' | 'releaseTask'

export async function runAction(s: Session, escrow: Address, functionName: SimpleAction, id: Hex): Promise<Hex> {
  const { request } = await s.publicClient.simulateContract({ account: s.account, address: escrow, abi: escrowAbi, functionName, args: [id] })
  return wait(s, await s.walletClient.writeContract(request))
}

export interface AttestationMessage {
  proofPackId: Hex
  taskId: Hex
  agent: Hex
  artifactHash: Hex
  specificationHash: Hex
  testSuiteHash: Hex
  reportHash: Hex
  passed: boolean
  issuedAt: string
}

export async function claim(s: Session, escrow: Address, message: AttestationMessage, signature: Hex): Promise<Hex> {
  const { request } = await s.publicClient.simulateContract({
    account: s.account,
    address: escrow,
    abi: escrowAbi,
    functionName: 'claim',
    args: [{ ...message, issuedAt: BigInt(message.issuedAt) }, signature],
  })
  return wait(s, await s.walletClient.writeContract(request))
}

// Approves exactly `amount` of the escrow's token for the escrow (never an unlimited amount).
export async function approveExact(s: Session, escrow: Address, amount: bigint): Promise<Hex> {
  const { token } = await tokenInfo(s, escrow)
  const { request } = await s.publicClient.simulateContract({ account: s.account, address: token, abi: erc20Abi, functionName: 'approve', args: [escrow, amount] })
  return wait(s, await s.walletClient.writeContract(request))
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}
