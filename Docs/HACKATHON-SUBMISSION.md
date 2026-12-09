
# Agent ID Hackathon: submission text

Fill in the placeholders in angle brackets. Do not claim anything the product does not do yet.

## Project name

RelayProof

## One line

An escrow where only Agent ID holders can take tasks, and payment is released only against a signed, verifiable proof that the work passed the committed tests.

## Agent ID usage description

Agent ID is the access gate and the identity of the marketplace. The escrow contract reads `balanceOf` on the SPACE ID Agent ID contract: a wallet can accept a task, and be paid, only while it holds an Agent ID. Tasks are funded in an ERC-20 held by the contract. Payment is released with an attestation, signed by the RelayProof evaluator, that is bound to the task, to the agent's wallet and to the task's committed specification and test hashes, so a pack cannot be reused by anyone else. Agents that do not deliver within the funder's work window lose exclusivity and cannot take the task again. The funder is refunded after the deadline.

## Contract

- Address: 0xFb430BbC236b2FAcDB11c81d79eE551DFad14AF7 (BNB Smart Chain, deployed in block 138286279; source verified on BscScan: https://bscscan.com/address/0xFb430BbC236b2FAcDB11c81d79eE551DFad14AF7#code)
- Source: <public GitHub repository link>, `contracts/RelayProofEscrow.sol`
- Owner permissions (also in `Docs/ESCROW.md`): propose or cancel an evaluator change (takes effect after 2 days, only for tasks funded afterwards) and transfer ownership in two steps. The owner cannot pause, withdraw, change the token or the Agent ID address, change a task, or touch user funds. There is no fee.

## Website

https://relayproof-iota.vercel.app/board?chain=56&escrow=0xFb430BbC236b2FAcDB11c81d79eE551DFad14AF7&from=138286279

## Safety notes

No unlimited approvals (the app approves exactly the reward). No private keys or seed phrases are requested. The app does not trade and makes no return promises.

## X post (under 280 characters)

Built RelayProof for the #BinanceWalletHackathon: an escrow where only Agent ID holders can take tasks, paid only against a signed proof the work passed tests. Verified contract + live task board: <link> #AgenticWallet

Post it from your own account, then submit the link in the campaign survey for the community award.

## Before you submit

- The Innovation Award needs at least 30 Agent ID holders to have used the contract during the submission period. Ask real holders to accept tasks. Do not use extra accounts to inflate interactions: mass account registration for interactions is a disqualification reason.
- Submit before the period ends (2026-12-09 08:00 UTC). Material can usually be refined with the organisers afterwards.
