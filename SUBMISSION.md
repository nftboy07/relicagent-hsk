# SUBMISSION.md — DoraHacks BUIDL draft (HSK Chain Horizon Hackathon)

Paste-ready draft. Fill every **TO BE FILLED** field after the live testnet
run (see FLOW.md), then submit before **3 Dec 2026, 09:30 IST**.

---

## Project name

RelicAgent

## Track

Agent Payments & A2A Settlement

## Tagline

Guardrailed agent-to-agent settlements on HashKey Chain — agents escrow, release, or refund payments under a counterparty allowlist, a spend cap, and human approval.

## Description

RelicAgent is a payments & settlement toolkit that lets AI agents pay each
other on HashKey Chain without handing them raw transfer power. It has two
parts:

**RelicSettle** (Solidity) is a dependency-free escrow contract for
agent-to-agent settlement:

1. The payer agent approves and calls `createSettlement(payee, amount,
   expiry)` — tokens move from the payer into the RelicSettle escrow.
2. The payer calls `release(id)` on delivery — the full amount lands with
   the payee agent.
3. Or the settlement is refunded under one clean rule: the payer may cancel
   at any time while escrowed, and after expiry anyone may trigger the
   refund.

On-chain guardrails are the point: a per-settlement cap set at deployment, a
strict Escrowed → Released/Refunded state machine (double-release and
double-refund all revert), payer-only release before expiry, zero-address /
zero-amount / past-expiry reverts, checks-effects-interactions ordering, and
a hand-rolled reentrancy mutex. The token address is a constructor
parameter — nothing about the settlement token is hardcoded, and all
amounts are raw token units.

**The RelicAgent toolkit** (Node.js, zero dependencies) is the agent side.
A local template parser (no external LLM — behaviour is predictable and
auditable) turns plain-language intents like "Pay agent 0x… 250 USDT for
data feed, expires in 2 days" into an ordered settlement plan
(approve → create → release/refund), with every step explained in plain
language from the actual numbers. Before anything may execute, guardrails
check the plan: a **counterparty allowlist** (settlements only with listed
agents — blocks are terminal and cannot be overridden by approval), a
**contract allowlist**, and a **per-task spend cap** (default $1,000).
Every value-moving step then pauses for explicit **human approval**, and
every plan, block, approval, skip and execution is written to an
**append-only audit log**.

**The HSP rail** is the toolkit's second settlement rail, built for this
track's requirement to pay through **HSP (HashKey Settlement Platform)**.
The planner can build the same payment intent as an HSP **Payment
Mandate** instead of an escrow settlement: the toolkit talks to HSP's
agentic-payment MCP server (QA rail on HashKey Chain testnet — open, no
credentials), creates the one-time mandate naming the payee, has a human
confirm the order, then receives an EIP-712 / EIP-3009
`TransferWithAuthorization` to sign. Before signing, the toolkit
**verifies the authorization client-side** — chain and token against
HSP's own chain config, payee and exact amount against the confirmed
order, validity window at most one hour — and refuses any mismatch
without signing. The payer then signs **locally** (key from an
environment variable only; a self-contained signer, so the key never
leaves the process), a second approval releases the signature, and the
**HSP Gateway executes the payment on-chain** — the payer pays no gas.
Three approval gates (confirm-order / sign / submit) and the same spend
cap and counterparty allowlist guard the flow, and the receipt records
the HSP order id, payment status and transaction hash. The rail is
tested offline against a mock MCP transport, including refusal tests:
wrong token, amount mismatch, expired validity, over-cap and unapproved
payments never reach the signer.

The full system was built and tested offline — 20 Foundry tests for the
contract (no forge-std; a vendored minimal harness) and 47 Node tests for
the toolkit — then executed live on HashKey Chain testnet for this
submission (evidence below).

## What was built

- `RelicSettle.sol` — the agent-to-agent settlement escrow (guardrails above).
- `MockHSK.sol` — minimal hand-written ERC-20 used for offline tests.
- A 20-case Foundry test suite covering the full lifecycle and every guardrail.
- The Node toolkit: intent parser, explained planner with a per-plan rail
  choice (escrow / HSP), guardrails (allowlists + spend cap),
  human-approval gating, simulated executor with SIMULATED-labelled
  receipts for both rails, a refusing live-executor stub, audit log.
- The HSP Payment Mandate client (`toolkit/src/hsp.js`): MCP transport
  (Streamable HTTP), the six mandate tools, pre-signing verification, a
  self-contained local EIP-712 signer (Keccak-256 + secp256k1, RFC 6979),
  and a runner that executes guardrail-validated HSP plans.
- A 47-case Node test suite (24 escrow rail + 23 HSP rail) covering
  parsing, cap/allowlist blocks, approval gating, release/refund
  execution, audit completeness, and — for HSP — the full mandate flow
  against a mock MCP transport plus every refusal path.
- A deploy script + cast-driven flow (approve → createSettlement →
  release, plus a refund path) executed live on HashKey Chain testnet —
  full transaction evidence below.

## Tech stack

Solidity 0.8.26 · Foundry (forge / cast) · Node.js ≥ 18 (zero dependencies) · HashKey Chain testnet · ERC-20 settlement token · HSP (HashKey Settlement Platform) agentic-payment MCP — QA rail

## Links & evidence

All on-chain evidence is from the live run of **2 Dec 2026** on **HashKey
Chain testnet — chain ID 133, RPC https://testnet.hsk.xyz**. Payer agent:
`0x99865654f47C238EE1411aa96c9c3CF3eeE7ba3F`. Rehearsal payee agent:
`0x0a036D003E7595eF535a4C72A696d85C797950B8`.

- **RelicSettle contract address (HashKey Chain testnet):** `0x6C10de1271ec3fF15770c4B107075b9F29b81A79`
- **Settlement token (MockHSK) address:** `0xe7091E3AAcC06e0a65a4ed8E15C7A752ae1f2d21` — RelicSettle was deployed against it with a per-settlement cap of 10,000 tokens (`maxAmount` = 10000000000000000000000 raw units).
- **Verified source (explorer link):** https://testnet-explorer.hsk.xyz/address/0x6C10de1271ec3fF15770c4B107075b9F29b81A79 — the source is `src/RelicSettle.sol` in this repository (solc 0.8.26, optimizer 200 runs).
- **Transaction hashes (live rehearsal, 2 Dec 2026):**
  - mint — 1,000 MockHSK to the payer: `0x1419c81e88100bb649610d9e06cb25bd2f84f5aed63a80e0415f6368025a02c1` (block 36503341)
  - approve — 250 MockHSK for settlement 0: `0xfd92c29ab585bc87e7d5906f22a040d411879ed97e955db0b39b4d8be8a9ae37` (block 36503346)
  - createSettlement — settlement 0 created, 250 MockHSK escrowed: `0xee6bf048f60cb167fc382b5bc1f93435e9c70b871725f0679aa9ef5364314b29` (block 36503350)
  - release — settlement 0 released, 250 MockHSK to the payee: `0x8789b83f3229d5c9c694df64ea19ad5bc4bc7943f40fdeb7dd80d3e0a4f70972` (block 36503357)
  - approve — 100 MockHSK for settlement 1: `0x4ac7ccaf1b587e94d37ef451f2b8b582a23327133146cef9528e038f41d14cdd` (block 36503363)
  - createSettlement — settlement 1 created, 100 MockHSK escrowed: `0xb7624603ee1401074d61910d28da2be4061cdf91570a03990d49012bf877f178` (block 36503368)
  - refund — settlement 1 refunded, 100 MockHSK back to the payer: `0x1a1a99bb12bea4e1f13903a1431a16e5aabd9d74ccfcbcf155edcaf44aada9cf` (block 36503376)
- **Final balances:** payee **250 MockHSK** (settlement 0 released); payer **750 MockHSK** (1,000 minted − 250 released; settlement 1's 100 returned by the refund).
- **HSP QA payment:** the toolkit is live-wired to the deployed contracts (chain 133) with all 67 tests green, and HSP's testnet USDC is pinned and verified on-chain (0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6, 6 decimals). The live QA payment call itself is not yet executed: the QA MCP endpoint currently refuses connections from our network exit (Cloudflare 403), and the payer wallet holds no testnet USDC (no public claim route exists for the chain-133 token). The HSP client, guardrails and mandate flow are complete and covered by the offline suite (23/23 HSP tests); the live call runs as soon as an unblocked route to the QA endpoint is available.
- **Mainnet deployment:** pending the organizer-facing decision. The hackathon rules require a mainnet (chain 177) deployment for demo selection and prize claim; this submission does **not** promise one.
- **GitHub repository:** https://github.com/nftboy07/relicagent-hsk
- **Demo video:** https://www.youtube.com/watch?v=RqOhDv3sRnQ

## Builder

Crypto Relic (solo)
