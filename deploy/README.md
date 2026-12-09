# Deploying RelayProofEscrow with Remix

`RelayProofEscrow.flattened.sol` is the whole contract in one file (OpenZeppelin 5.6.1 included), generated from `contracts/RelayProofEscrow.sol`. It compiles with Solidity 0.8.28, EVM version cancun, optimizer on with 200 runs. Use exactly those settings in Remix and again when verifying on BscScan, or the verified code will not match.

## 1. Compile in Remix

1. Open https://remix.ethereum.org and create `RelayProofEscrow.flattened.sol`. Paste the file contents.
2. Solidity compiler tab: compiler `0.8.28`, open Advanced Configurations, EVM version `cancun`, tick Enable optimization with `200`. Compile.

## 2. Deploy

1. Deploy tab, Environment: `Injected Provider`. Your wallet must be on BNB Smart Chain (chain id 56) and hold some BNB for gas.
2. Contract: `RelayProofEscrow`. Constructor arguments:

| Argument | Value |
|---|---|
| `usdc_` | The ERC-20 the tasks pay in. Candidate: `0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d` (reports "USD Coin", USDC, 18 decimals). Open it on BscScan and confirm it is the token you want. |
| `agentId_` | `0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F` (SPACE ID Agent ID, from the hackathon announcement) |
| `evaluator_` | The address that signs ProofPacks. Default: `0xD9aDf34d42A1360E26013107680A186E892e674c` (the RelayProof issuer key). It can be replaced later (2 day delay, applies to new tasks only). |
| `initialOwner` | Your own wallet address. |

3. Press Transact and confirm in your wallet. Copy the contract address and note the deployment block number.

## 3. Verify on BscScan

BscScan, your contract, Contract, Verify and Publish: compiler type Solidity (Single file), version `v0.8.28`, license MIT. On the next page: optimization Yes with 200 runs, EVM version cancun, paste the flattened file, and give the ABI-encoded constructor arguments (the hex at the end of the creation transaction input, after the contract bytecode).

## 4. Use it

Board link: `/board?chain=56&escrow=<your contract>&from=<deployment block>`. Funders can create open tasks there with "Fund open tasks". The owner can only propose or cancel an evaluator change and transfer ownership. See `Docs/ESCROW.md`.

## Deployed

Escrow: `0xFb430BbC236b2FAcDB11c81d79eE551DFad14AF7` on BNB Smart Chain (56), block 138286279, transaction `0xc84201c1c0787cd201e9f681f120282e91642c025adffe6f3e6859123c8f3331`. The deployed code has the optimizer OFF (Remix default), so verify on BscScan with optimization No. The code is the same for EVM version cancun, osaka and prague.

Constructor arguments (ABI-encoded, no 0x):
`0000000000000000000000008ac76a51cc950d9822d68b83fe1ad97b32cd580d00000000000000000000000060b9262456de011f7d15a54cdd8c48baaa8b022f000000000000000000000000d9adf34d42a1360e26013107680a186e892e674c000000000000000000000000b301065202e27cde22dbc952b664c4436897f63f`
