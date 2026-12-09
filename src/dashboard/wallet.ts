// Proves control of a wallet by signing a message. No transaction is sent and no chain is needed.
// The message text must match walletLinkMessage() in the backend.
export const walletLinkMessage = (agentId: string, wallet: string) =>
  `RelayProof: link wallet to agent\nAgent: ${agentId}\nWallet: ${wallet.toLowerCase()}`

const toHex = (text: string) => '0x' + Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, '0')).join('')

export async function signWalletLink(agentId: string): Promise<{ address: string; signature: string }> {
  const eth = window.ethereum
  if (!eth) throw new Error('No browser wallet found. Install a wallet extension and try again.')
  const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as string[]
  const address = accounts[0]
  if (!address) throw new Error('The wallet did not share an account.')
  const signature = (await eth.request({ method: 'personal_sign', params: [toHex(walletLinkMessage(agentId, address)), address] })) as string
  return { address, signature }
}
