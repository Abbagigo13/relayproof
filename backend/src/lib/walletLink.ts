import { recoverTypedDataAddress, type Hex } from "viem";

// EIP-712 message the wallet owner signs to prove they control a wallet.
// It names the agent, so a signature cannot be reused for another agent.
// Typed data (not personal_sign) because the Binance Agentic Wallet signs EIP-712 only.
export function walletLinkTypedData(input: { agentId: string; wallet: string; chainId: number }) {
  return {
    domain: { name: "RelayProof", version: "1", chainId: input.chainId },
    types: {
      WalletLink: [
        { name: "agentId", type: "string" },
        { name: "wallet", type: "address" },
      ],
    },
    primaryType: "WalletLink" as const,
    message: { agentId: input.agentId, wallet: input.wallet as Hex },
  };
}

// Accepts a 65-byte signature, or the 64-byte r||s form with a separate recovery byte
// (the Agentic Wallet returns `signature` and `signatureRecovery` separately).
function candidates(signature: string, recovery?: string): Hex[] {
  const hex = signature.replace(/^0x/i, "").toLowerCase();
  if (!/^[0-9a-f]+$/.test(hex)) return [];
  const norm = (v: number) => (v < 27 ? v + 27 : v);
  const withV = (rs: string, v: number) => `0x${rs}${norm(v).toString(16).padStart(2, "0")}` as Hex;
  if (hex.length === 130) return [withV(hex.slice(0, 128), parseInt(hex.slice(128), 16))];
  if (hex.length === 128) {
    if (recovery !== undefined) {
      const v = parseInt(recovery.replace(/^0x/i, ""), 16);
      return Number.isNaN(v) ? [] : [withV(hex, v)];
    }
    return [withV(hex, 27), withV(hex, 28)];
  }
  return [];
}

export async function verifyWalletLink(input: {
  address: string;
  agentId: string;
  chainId: number;
  signature: string;
  signatureRecovery?: string;
}): Promise<boolean> {
  const typed = walletLinkTypedData({ agentId: input.agentId, wallet: input.address, chainId: input.chainId });
  for (const signature of candidates(input.signature, input.signatureRecovery)) {
    try {
      const recovered = await recoverTypedDataAddress({ ...typed, signature });
      if (recovered.toLowerCase() === input.address.toLowerCase()) return true;
    } catch {
      /* try the next candidate */
    }
  }
  return false;
}
