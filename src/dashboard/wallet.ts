// Proves control of a wallet by signing a message. No transaction is sent and no chain is needed.
// The message text must match walletLinkMessage() in the backend.
export const walletLinkMessage = (agentId: string, wallet: string) =>
  `RelayProof: link wallet to agent\nAgent: ${agentId}\nWallet: ${wallet.toLowerCase()}`

export const toHex = (text: string) => '0x' + Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, '0')).join('')

export async function signWalletLink(agentId: string): Promise<{ address: string; signature: string }> {
  const eth = window.ethereum
  if (!eth) throw new Error('No browser wallet found. Install a wallet extension and try again.')
  const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as string[]
  const address = accounts[0]
  if (!address) throw new Error('The wallet did not share an account.')
  const signature = (await eth.request({ method: 'personal_sign', params: [toHex(walletLinkMessage(agentId, address)), address] })) as string
  return { address, signature }
}

// Signs in with a wallet: ask the API for a one-time message, have the wallet sign it, send the signature back.
// Nothing is sent on chain and no network switch is needed.
export async function signInWithWallet(
  authenticate: (address: string, sign: (message: string) => Promise<string>) => Promise<void>,
): Promise<void> {
  const eth = window.ethereum
  if (!eth) throw new Error('No browser wallet found. Install a wallet extension, or open this page in your wallet app\'s browser.')
  let accounts: string[]
  try {
    accounts = (await eth.request({ method: 'eth_requestAccounts' })) as string[]
  } catch (err) {
    throw new Error(isRejection(err) ? 'You cancelled the wallet connection.' : 'The wallet could not connect.')
  }
  const address = accounts[0]
  if (!address) throw new Error('The wallet did not share an account.')
  await authenticate(address, async (message) => {
    try {
      return (await eth.request({ method: 'personal_sign', params: [toHex(message), address] })) as string
    } catch (err) {
      throw new Error(isRejection(err) ? 'You cancelled the signature request. Nothing was sent.' : 'The wallet could not sign the message.')
    }
  })
}

const isRejection = (err: unknown) => typeof err === 'object' && err !== null && (err as { code?: number }).code === 4001
