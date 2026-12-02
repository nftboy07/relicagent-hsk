# RelicAgent — guardrailed AI-agent payments & settlement for HashKey Chain

**By Crypto Relic** · Built for the **HSK Chain Horizon Hackathon** (DoraHacks),
track **Agent Payments & A2A Settlement** · Submission deadline **3 Dec 2026, 09:30 IST**

RelicAgent is a two-part toolkit that lets AI agents pay each other safely on
HashKey Chain:

1. **RelicSettle** — a small, dependency-free Solidity escrow contract. A
   payer agent escrows ERC-20 tokens for a payee agent; the payer releases
   them on delivery, or the funds are refunded under one clean rule.
2. **The Node toolkit** — a zero-dependency planner that turns plain-language
   payment intents ("Pay agent 0x… 250 USDT for data feed, expires in 2
   days") into explained, guardrail-checked, human-approved settlement
   plans, with an append-only audit log and a simulated executor.

The toolkit settles over **two rails**, chosen per plan:

- **Escrow rail** (default) — the `RelicSettle` contract above.
- **HSP rail** — **HSP (HashKey Settlement Platform) Payment Mandates**, the
  payments track's required rail: the toolkit creates a mandate on HSP,
  verifies the prepared EIP-3009 authorization client-side, signs it
  locally, and lets the HSP Gateway execute the payment. See
  [The HSP rail](#the-hsp-rail--payment-mandates) below.

This build is **fully offline**: the contract is tested against a mock
token, and the toolkit runs against sample state with SIMULATED receipts.
Nothing here touches a network, deploys a contract, or moves real funds.
HashKey Chain's live parameters are deliberately **not** guessed — every
one of them is marked `TODO(live)` and listed in the "Going live" checklist.

## The settlement flow

```
 payer agent ──approve──▶ settlement token
 payer agent ──createSettlement(payee, amount, expiry)──▶ RelicSettle  (tokens escrowed)
 payer agent ──release(id)──▶ payee agent receives the tokens
        ── or ──
 payer agent ──refund(id)──▶ tokens return to the payer   (any time, while escrowed)
 anyone ──refund(id)──▶ tokens return to the payer        (only after expiry)
```

**The refund rule (one clean rule):** while a settlement is escrowed, the
payer may refund/cancel it at any time; after the expiry passes, anyone may
trigger the refund. A released settlement can never be refunded, and a
refunded settlement can never be released.

## The toolkit flow

```
 plain-language intent
        │
        ▼
 intents.js ── parse locally (fixed templates, no external LLM)
        │
        ▼
 planner.js ── ordered steps, each explained from the actual numbers
        │
        ▼
 guardrails.js ── counterparty allowlist · contract allowlist · spend cap
        │           (blocked steps are terminal: approval cannot override)
        ▼
 human approval ── every value-moving step pauses for an explicit yes
        │
        ▼
 executor.js ── SimulatedExecutor runs the plan on sample state and issues
                SIMULATED receipts; LiveExecutor is a stub that refuses
                to fabricate results until it is wired (TODO(live))
        │
        ▼
 audit.js ── append-only log of plans, blocks, approvals, executions
```

## The HSP rail — Payment Mandates

The Agent Payments & A2A Settlement track requires payments to run through
**HSP (HashKey Settlement Platform)**: the Payment Agent takes the receiving
agent's terms, creates a **Payment Mandate**, completes the wallet
signature, and HSP's Gateway verifies and executes the on-chain payment.
`toolkit/src/hsp.js` implements that flow against HSP's agent rail — an
**MCP server (Streamable HTTP)**:

- **Endpoint (QA / sandbox):** `https://mcp-qa.hashkeymerchant.com/`,
  network `hashkey-testnet` (HashKey Chain testnet, chain 133), fallback
  network `base-sepolia`. HashKey also directs hackathon teams to test
  USDC payments on Ethereum Sepolia with Circle's USDC.
- **No credentials.** The agentic-payment MCP rail is open: HSP holds the
  app key and secret server-side, so there is nothing to register and no
  key to configure. (The separate REST Merchant API *does* require
  merchant-console registration — RelicAgent does not use it.)
- **One payment:** `get_chain_config` → `create_order` (the one-time
  mandate naming the payee) → `get_order` (a human confirms merchant,
  payee, payer) → `prepare_payment` (returns EIP-712 data for an EIP-3009
  `TransferWithAuthorization`) → **client verifies** → human approves →
  payer **signs locally** (key from an environment variable only, via a
  self-contained Keccak-256 + secp256k1 signer — the key never leaves the
  process) → second approval → `finalize_payment` → `submit_payment`
  (the Gateway broadcasts; **the payer pays no gas**) → `query_payment`
  polled to `payment-safe` / `payment-finalized` / `payment-failed`.
- **Verification before signing is a hard guardrail.** The prepared
  authorization must match the chain config (chain + token), the confirmed
  order (payee + exact amount, at most price + 10%), the payer, and a
  validity window of at most 1 hour that has not expired. Any mismatch
  refuses the payment — the signer is never invoked. The spend cap and
  counterparty allowlist are checked before the order is even created,
  and three approval gates (`confirm-order`, `sign`, `submit`) pause the
  flow; an unapproved payment is never signed, and the signature leaves
  the process only after the submit gate.
- **Runtime facts are never hardcoded:** the settlement token address and
  its decimals come from `get_chain_config` at runtime (on chain 133 that
  is HSP's testnet USDC). The escrow rail keeps using our own MockHSK.
- **Receipts** record the order id, payment id, payment status and tx
  hash; every mandate step, refusal and approval wait lands in the audit
  log (`HSP_*` entries).
- The planner picks the rail per plan (`buildPlan(..., { rail: 'hsp' })`);
  the SimulatedExecutor simulates the mandate lifecycle offline, and
  `executeHspPlan()` runs a guardrail-validated HSP plan against the real
  MCP flow. The live runbook is `FLOW.md` §8; the mechanics were pinned
  from a working integration in `HSP-AND-MAINNET.md`.

## Guardrails

**Contract (`RelicSettle.sol`)**

- **Per-settlement cap** — `maxAmount` set at construction; larger
  settlements revert.
- **State machine** — every settlement is `Escrowed`, `Released`, or
  `Refunded`; double-release and double-refund revert.
- **Access rules** — only the payer can release, and only before expiry.
- **Input checks** — zero payee, zero amount, non-future expiry, and a zero
  token address / zero cap at construction all revert.
- **Reentrancy mutex** — hand-rolled, no external libraries anywhere in the
  project (no OpenZeppelin, no forge-std — the test harness is vendored).
- The token is passed in at construction. No token address, chain ID, and
  no decimal count is hardcoded anywhere; all amounts are raw token units.

**Toolkit**

- **Counterparty allowlist** — a plan may only settle with a listed payee
  agent; every value step of a plan paying an unlisted agent is blocked.
- **Contract allowlist** — steps may only call allowlisted contracts.
- **Per-task spend cap** — default **$1,000** total USD value of
  value-moving steps; if the task total is over the cap, every value step
  is blocked.
- **Human approval** — every value-moving step is skipped unless a human
  explicitly approved it.
- **Append-only audit log** — plans, guardrail blocks, approvals, skips and
  executions are all recorded in order.
- **HSP pre-signing verification** — on the HSP rail, the prepared EIP-3009
  authorization is checked against the chain config, the confirmed order,
  the payer and a ≤1-hour validity window before signing; mismatches are
  refused, never signed. Three approval gates (confirm-order / sign /
  submit) mirror the toolkit's approval rule inside the mandate flow.

All addresses in `toolkit/src/config.js` are **SAMPLE** addresses
(format-valid, not real accounts or deployments), and prices are sample
prices for offline valuation only.

## Repository layout

| Path | What |
|---|---|
| `src/RelicSettle.sol` | The agent-to-agent settlement escrow contract |
| `src/MockHSK.sol` | Minimal hand-written ERC-20 stand-in for tests/local demos (public mint — test only) |
| `test/MinimalTest.sol` | Tiny vendored cheatcode/assert harness (offline substitute for forge-std) |
| `test/RelicSettle.t.sol` | 20 tests: full lifecycle, refund rules, every guardrail |
| `script/Deploy.s.sol` | Deploy skeleton — token from `$SETTLEMENT_TOKEN_ADDRESS`, cap from `$MAX_AMOUNT` |
| `toolkit/src/intents.js` | Local intent templates + goal parser (pay / release / refund / list) |
| `toolkit/src/planner.js` | Turns intents into ordered, explained, approval-gated plans (rail choice: escrow / HSP) |
| `toolkit/src/guardrails.js` | Counterparty + contract allowlists and the spend cap |
| `toolkit/src/executor.js` | SimulatedExecutor (SIMULATED receipts for both rails) + refusing LiveExecutor stub |
| `toolkit/src/hsp.js` | HSP Payment Mandate rail: MCP client, pre-signing verification, local EIP-712 signer, plan runner |
| `toolkit/src/audit.js` | Append-only audit log |
| `toolkit/src/sampleState.js` | Sample balances, escrow totals and pre-existing settlements |
| `toolkit/src/config.js` | SAMPLE addresses, allowlists, sample prices, default policy, HSP rail config |
| `toolkit/test/run-tests.js` | 24 offline Node tests for the escrow rail |
| `toolkit/test/hsp-tests.js` | 23 offline Node tests for the HSP rail (mock MCP transport) |
| `FLOW.md` | The exact end-to-end live runbook for HashKey Chain testnet |
| `SUBMISSION.md` | DoraHacks BUIDL submission draft |

## Build & test (fully offline)

```bash
forge test --offline        # 20 Solidity tests
node toolkit/test/run-tests.js   # 24 Node tests (escrow rail)
node toolkit/test/hsp-tests.js   # 23 Node tests (HSP rail, mock MCP transport)
npm test                    # all three suites
```

Pinned: solc 0.8.26, optimizer 200 runs, `offline = true` in `foundry.toml`;
Node ≥ 18, zero dependencies.

## Going live — TODO(live)

The contract and toolkit are complete and tested offline. To run the real
settlement flow on HashKey Chain testnet, these parameters must be pinned
from the **official HashKey Chain documentation** — they are marked
`TODO(live)` throughout `script/Deploy.s.sol`, `FLOW.md`, and
`toolkit/src/config.js` / `executor.js`:

- [ ] HashKey Chain testnet **chain ID**
- [ ] HashKey Chain testnet **RPC URL**
- [ ] **Block explorer** URL (for source verification + tx links)
- [ ] Real **settlement token address(es)** on the testnet (USDT/USDC/HSK as applicable)
- [ ] **Faucet / claim route** for test tokens and the native gas token
- [ ] **Verification route** (explorer UI vs `forge verify-contract`)
- [ ] Deploy `RelicSettle` + **verify the source** on the explorer
- [ ] Run **one full settlement** (approve → createSettlement → release) and one refund
- [ ] Run **one HSP QA payment** end to end (FLOW.md §8) — pin the runtime testnet USDC address from `get_chain_config` into LIVE-PARAMS.md, and record the order id / payment status / tx hash
- [ ] **Capture the tx hashes** and fill every TO BE FILLED field in `SUBMISSION.md`

Then follow `FLOW.md` step by step and submit the BUIDL on DoraHacks before
**3 Dec 2026, 09:30 IST**.

## License

MIT
