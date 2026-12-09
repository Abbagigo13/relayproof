// Typed client for the RelayProof backend (see Docs/API.md). Requests go through the /api proxy.

export type TaskStatus = 'DRAFT' | 'OPEN' | 'SUBMITTED' | 'VERIFYING' | 'COMPLETED' | 'FAILED' | 'CANCELLED'
export type SubmissionStatus = 'RECEIVED' | 'QUEUED' | 'VERIFYING' | 'PASSED' | 'FAILED' | 'REJECTED'
export type JobStatus = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'TIMED_OUT' | 'CANCELLED'
export type StepStatus = 'PASSED' | 'FAILED' | 'SKIPPED' | 'ERROR'

export const TASK_STATUSES: TaskStatus[] = ['DRAFT', 'OPEN', 'SUBMITTED', 'VERIFYING', 'COMPLETED', 'FAILED', 'CANCELLED']
export const JOB_STATUSES: JobStatus[] = ['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'TIMED_OUT', 'CANCELLED']

export interface Task {
  id: string
  ownerId: string | null
  title: string
  description: string
  requirements: string
  specificationHash: string
  testSuiteHash: string | null
  status: TaskStatus
  deadline: string | null
  escrowChainId?: number | null
  escrowContract?: string | null
  escrowFunder?: string | null
  createdAt: string
  updatedAt: string
  versions?: TaskVersion[]
}

export interface TaskVersion {
  id: string
  taskId: string
  version: number
  specification: string
  specificationHash: string
  testSuiteHash: string | null
  // The test suite itself is only returned to the task owner.
  hasTestSuite?: boolean
  testSuite?: string | null
  createdAt: string
}

export interface Agent {
  id: string
  name: string
  description: string | null
  ownerId: string | null
  walletAddress: string | null
  identityStatus: 'UNVERIFIED' | 'PENDING' | 'VERIFIED'
  hasApiKey: boolean
  walletVerifiedAt: string | null
  apiKeyPrefix: string | null
  apiKeyCreatedAt: string | null
  createdAt: string
}

// Returned once, when an agent is created or its key is rotated.
export type AgentWithKey = Agent & { apiKey: string }

export interface User {
  id: string
  walletAddress: string | null
  displayName: string
  role: 'USER' | 'ADMIN'
}

export interface AuthResult {
  user: User
  token: string
  expiresAt: string
}

export interface ProofPackSummary {
  id: string
  submissionId: string
  taskId: string
  taskTitle: string
  passed: boolean
  artifactHash: string
  reportHash: string
  signer: string
  createdAt: string
}

export interface ProofPackDocument {
  schemaVersion: string
  id: string
  issuedAt: string
  taskId: string
  submissionId: string
  artifact: { type: string; repositoryUrl: string; commit: string; hashAlgorithm: string; hash: string; fileCount: number; totalBytes: number }
  commitments: { taskVersion: number; specificationHash: string; testSuiteHash: string | null }
  settlement: { chainId: number; contract: string; funder: string; onchainTaskId: string; agent: string } | null
  result: {
    passed: boolean
    buildStatus: StepStatus
    testStatus: StepStatus
    exitCode: number | null
    tests: { total: number; passed: number; failed: number } | null
    summary: string
    timedOut: boolean
  }
  report: {
    hashAlgorithm: string
    hash: string
    document: {
      durationMs: number
      environment: { hash: string; runner: string; image: string; imageId: string }
      steps: { name: string; command: string; network: string; exitCode: number | null; timedOut: boolean; durationMs: number }[]
    }
  }
  attestation: {
    standard: string
    domain: { name: string; version: string; chainId: number }
    message: { reportHash: string; issuedAt: string }
    signer: string
    signature: string
  }
  limitations: string[]
}

export interface ProofPackVerification {
  valid: boolean
  signer: string | null
  signerStatus: 'ACTIVE' | 'RETIRED' | 'UNKNOWN'
  checks: { id: string; label: string; ok: boolean; detail?: string }[]
}

export interface EvaluatorInfo {
  activeSigner: string | null
  domain: { name: string; version: string; chainId: number }
  keys: { address: string; status: 'ACTIVE' | 'RETIRED'; since: string }[]
}

export interface VerificationResult {
  id: string
  verificationJobId: string
  buildStatus: StepStatus
  testStatus: StepStatus
  exitCode: number | null
  environmentHash: string | null
  reportHash: string | null
  summary: string | null
  testsTotal: number | null
  testsPassed: number | null
  testsFailed: number | null
  durationMs: number | null
  createdAt: string
}

export interface VerificationJob {
  id: string
  submissionId: string
  status: JobStatus
  attempt: number
  runnerVersion: string | null
  startedAt: string | null
  completedAt: string | null
  errorCode: string | null
  createdAt: string
  result?: VerificationResult | null
}

export interface Submission {
  id: string
  taskId: string
  agentId: string
  artifactType: 'GIT_REPOSITORY' | 'ARCHIVE'
  repositoryUrl: string | null
  commitHash: string | null
  archiveHash: string | null
  artifactHash: string | null
  status: SubmissionStatus
  createdAt: string
  jobs?: (VerificationJob & { result: (VerificationResult & { proofPacks?: { id: string; passed: boolean }[] }) | null })[]
}

export interface Health {
  success: boolean
  service: string
  status: string
  database: 'connected' | 'unavailable'
  timestamp: string
}

export interface Pagination {
  page: number
  limit: number
  total: number
  totalPages: number
}

export interface Page<T> {
  items: T[]
  pagination: Pagination
}

// Empty in development (the dev server proxies /api). Set VITE_API_URL at build time to call a hosted backend.
const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')

export class ApiError extends Error {
  status: number
  code: string
  details: { path: string; message: string }[]
  constructor(status: number, code: string, message: string, details: { path: string; message: string }[] = []) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
  fieldErrors(): Record<string, string> {
    return Object.fromEntries(this.details.map((d) => [d.path, d.message]))
  }
}

const TOKEN_KEY = 'relayproof.session'
let onUnauthorized: (() => void) | undefined

export const getToken = () => localStorage.getItem(TOKEN_KEY)
export const setToken = (token: string | null) => (token ? localStorage.setItem(TOKEN_KEY, token) : localStorage.removeItem(TOKEN_KEY))
export const setUnauthorizedHandler = (fn: (() => void) | undefined) => {
  onUnauthorized = fn
}

async function request<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ data: T; pagination?: Pagination }> {
  let res: Response
  const token = getToken()
  const headers: Record<string, string> = {}
  if (init.body !== undefined) headers['content-type'] = 'application/json'
  if (token) headers.authorization = `Bearer ${token}`
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    })
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the RelayProof API. Check that the backend is running on port 4000.')
  }
  const body = await res.json().catch(() => null)
  if (res.status === 401 && token && !path.startsWith('/api/auth/login') && !path.startsWith('/api/auth/register')) {
    setToken(null)
    onUnauthorized?.()
  }
  if (!res.ok || !body?.success) {
    throw new ApiError(res.status, body?.error?.code ?? 'UNKNOWN', body?.error?.message ?? `Request failed (${res.status}).`, body?.error?.details ?? [])
  }
  return { data: body.data as T, pagination: body.pagination }
}

async function list<T>(path: string): Promise<Page<T>> {
  const { data, pagination } = await request<T[]>(path)
  return { items: data, pagination: pagination as Pagination }
}

function qs(params: Record<string, string | number | undefined>) {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v))
  const s = q.toString()
  return s ? `?${s}` : ''
}

export type SubmissionInput =
  | { agentId: string; artifactType: 'GIT_REPOSITORY'; repositoryUrl: string; commitHash: string }
  | { agentId: string; artifactType: 'ARCHIVE'; archiveHash: string }

export const api = {
  health: async (): Promise<Health> => {
    const res = await fetch(`${API_BASE}/api/health`)
    if (!res.ok) throw new Error('unhealthy')
    return res.json()
  },
  listTasks: (p: { page?: number; limit?: number; status?: string }) => list<Task>(`/api/tasks${qs(p)}`),
  getTask: async (id: string) => (await request<Task>(`/api/tasks/${id}`)).data,
  createTask: async (body: { title: string; description: string; requirements: string; testSuite?: string; deadline?: string }) =>
    (await request<Task>('/api/tasks', { method: 'POST', body })).data,
  updateTask: async (id: string, body: { status?: TaskStatus; title?: string; description?: string; deadline?: string | null; escrow?: { chainId: number; contract: string; funder: string } | null }) =>
    (await request<Task>(`/api/tasks/${id}`, { method: 'PATCH', body })).data,
  createVersion: async (id: string, body: { specification: string; testSuite?: string }) =>
    (await request<TaskVersion>(`/api/tasks/${id}/versions`, { method: 'POST', body })).data,

  authNonce: async (address: string) =>
    (await request<{ message: string; nonce: string; expiresAt: string }>('/api/auth/nonce', { method: 'POST', body: { address } })).data,
  authVerify: async (body: { nonce: string; signature: string }) =>
    (await request<AuthResult>('/api/auth/verify', { method: 'POST', body })).data,
  logout: async () => (await request<null>('/api/auth/logout', { method: 'POST' })).data,
  me: async () => (await request<{ kind: 'user'; user: User } | { kind: 'agent'; agentId: string }>('/api/auth/me')).data,

  listAgents: (p: { page?: number; limit?: number }) => list<Agent>(`/api/agents${qs(p)}`),
  createAgent: async (body: { name: string; description?: string; walletAddress?: string }) =>
    (await request<AgentWithKey>('/api/agents', { method: 'POST', body })).data,
  linkAgentWallet: async (id: string, body: { address: string; signature: string }) =>
    (await request<Agent>(`/api/agents/${id}/wallet`, { method: 'POST', body })).data,
  rotateAgentKey: async (id: string) => (await request<AgentWithKey>(`/api/agents/${id}/api-key`, { method: 'POST' })).data,

  listSubmissions: (taskId: string, p: { page?: number; limit?: number }) => list<Submission>(`/api/tasks/${taskId}/submissions${qs(p)}`),
  getSubmission: async (id: string) => (await request<Submission>(`/api/submissions/${id}`)).data,
  createSubmission: async (taskId: string, body: SubmissionInput) =>
    (await request<Submission>(`/api/tasks/${taskId}/submissions`, { method: 'POST', body })).data,

  requestVerification: async (submissionId: string) =>
    (await request<VerificationJob>(`/api/submissions/${submissionId}/verifications`, { method: 'POST' })).data,
  listVerifications: (p: { page?: number; limit?: number; status?: string; submissionId?: string }) =>
    list<VerificationJob>(`/api/verifications${qs(p)}`),
  getVerification: async (id: string) => (await request<VerificationJob>(`/api/verifications/${id}`)).data,
  listProofPacks: (p: { page?: number; limit?: number; passed?: string }) => list<ProofPackSummary>(`/api/proofpacks${qs(p)}`),
  getProofPack: async (id: string) => (await request<ProofPackDocument>(`/api/proofpacks/${id}`)).data,
  verifyProofPack: async (id: string) => (await request<ProofPackVerification>(`/api/proofpacks/${id}/verify`)).data,
  evaluator: async () => (await request<EvaluatorInfo>('/api/evaluator')).data,
  getVerificationLogs: async (id: string) =>
    (await request<{ available: boolean; log: string; truncated: boolean }>(`/api/verifications/${id}/logs`)).data,
}
