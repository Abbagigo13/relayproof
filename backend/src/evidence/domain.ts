import { DOMAIN_NAME, DOMAIN_VERSION, type AttestationDomain } from "./proofpack.js";

// Domain for packs that are not linked to an escrow contract. Linked packs use the contract's chain
// id and address instead (see issuer.ts), because the contract's EIP-712 domain includes both.
export const evaluatorDomain = (): AttestationDomain => ({
  name: DOMAIN_NAME,
  version: DOMAIN_VERSION,
  chainId: Number(process.env.EVALUATOR_CHAIN_ID ?? 97),
});
