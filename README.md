# RelicAgent

**Guardrailed payments and settlement for AI agents on HashKey Chain.**

RelicAgent lets AI agents pay each other without handing them a blank cheque.
A payer agent's intent — *"pay agent 0x… 250 USDT for a data feed, expires in
2 days"* — is parsed locally, turned into an explained settlement plan,
checked against hard guardrails, approved by a human, and only then executed.
Every step is written to an append-only audit log.

![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)
![Node](https://img.shields.io/badge/node-%3E%3D18-green.svg)
![Solidity](https://img.shields.io/badge/solidity-escrow%20contract-lightgrey.svg)

## What is in the box

| Part | What it does |
| --- | --- |
| **RelicSettle** (`src/RelicSettle.sol`) | A small, dependency-free Solidity escrow. The payer escrows ERC-20 tokens for a payee; the payer releases on delivery, or the funds are refunded under one clean rule (below). |
| **Node toolkit** (`toolkit/`) | A zero-dependency planner: intent parsing → explained plan → guardrail checks → human approval → execution, with an append-only audit log. |
| **HSP rail** (`toolkit/src/hsp.js`) | Settlement over HSP (HashKey Settlement Platform) Payment Mandates: mandate creation, client-side verification of the prepared EIP-3009 authorization, local signing, gateway execution. |

## The two settlement rails

- **Escrow rail** (default) — the `RelicSettle` contract:

  ```
  payer ──approve──▶ settlement token
  payer ──createSettlement(payee, amount, expiry)──▶ RelicSettle (tokens escrowed)
  payer ──release(id)──▶ payee receives the tokens
         ── or ──
  payer ──refund(id)──▶ tokens return to the payer   (any time, while escrowed)
  anyone ──refund(id)──▶ tokens return to the payer  (only after expiry)
  ```

  **The refund rule:** while a settlement is escrowed, the payer may cancel
  it at any time; after expiry, anyone may trigger the refund. A released
  settlement can never be refunded, and a refunded settlement can never be
  released.

- **HSP rail** — Payment Mandates on HSP's agent rail (an MCP server,
  Streamable HTTP). Flow: `get_chain_config` → `create_order` →
  `get_order` (human confirms the parties) → `prepare_payment` →
  client-side verification → human approval → local signing → gateway
  execution. The signing key comes from an environment variable only and
  never leaves the machine. Details: [HSP-AND-MAINNET.md](HSP-AND-MAINNET.md).

## Guardrails are not advisory

The toolkit's guardrails — counterparty allowlist, contract allowlist, and a
spend cap — are enforced in code, not in prompts. A blocked step is terminal:
human approval cannot override a guardrail block. Every value-moving step
pauses for an explicit human yes, and plans, blocks, approvals, and
executions all land in the append-only audit log.

Full walkthrough: [FLOW.md](FLOW.md).

## Quickstart

Requirements: Node.js ≥ 18, and [Foundry](https://book.getfoundry.sh/) for
the contract tests.

```sh
git clone https://github.com/nftboy07/relicagent-hsk.git
cd relicagent-hsk
npm test
```

`npm test` runs the toolkit test suites and the Foundry contract tests.
No dependencies are installed — the toolkit is zero-dependency by design.

## Repository layout

```
src/            RelicSettle.sol (escrow) and MockHSK.sol (test token)
test/           Foundry tests for the escrow contract
script/         Foundry deployment script
toolkit/src/    intent parser, planner, guardrails, executors, audit log, HSP rail
toolkit/test/   toolkit test suites
FLOW.md             end-to-end flow, step by step
HSP-AND-MAINNET.md  the HSP rail and the road to mainnet
LIVE-PARAMS.md      every live-network parameter, in one checklist
```

## Status

This is an **offline build**. The contract is tested against a mock token
and the toolkit executes against sample state with simulated receipts; the
live executor is a stub that refuses to fabricate results until it is wired.
HashKey Chain's live parameters are deliberately **not guessed** — each one
is marked `TODO(live)` and collected in [LIVE-PARAMS.md](LIVE-PARAMS.md).
Nothing in this repository touches a network, deploys a contract, or moves
real funds.

## Provenance

Built by **Crypto Relic** for the HSK Chain Horizon Hackathon (DoraHacks),
track *Agent Payments & A2A Settlement*. The original hackathon submission
notes are kept in [SUBMISSION.md](SUBMISSION.md) and the demo walkthrough in
[DEMO-SCRIPT.md](DEMO-SCRIPT.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). The short version: keep the
zero-dependency rule, keep guardrails non-overridable, and make the tests
pass.

## License

MIT — see [LICENSE](LICENSE).
