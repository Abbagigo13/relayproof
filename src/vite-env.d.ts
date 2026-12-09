/// <reference types="vite/client" />

interface Window {
  // Injected by browser wallets. Only used to sign a message, never to send a transaction.
  ethereum?: { request(args: { method: string; params?: unknown[] }): Promise<unknown> }
}
