# HSK Chain Horizon — HSP Requirements & Mainnet Deployment Cost

Researched 23 Nov 2026 (follow-up to LIVE-PARAMS.md). Research only — no accounts created,
nothing applied for, bought, or deployed.

**Key evidence source:** beyond the official pages, the decisive source is the public repo of
**AgentSettle (Ultravioleta DAO)** — a Mumbai-edition *Agent Payments & A2A Settlement* project
that actually integrated HSP and deployed on HashKey mainnet:
https://github.com/0xultravioleta/agentsettle-hsk (README and `.env.example` read in full).
Where their repo is the source, it is cited as such — it is a working integration, not marketing.

Hackathon rules baseline (DoraHacks Seoul page, per LIVE-PARAMS.md §5):
https://dorahacks.io/hackathon/hskchainseoul/detail — deadline 3 Dec 2026 13:00 KST = 09:30 IST;
mainnet deployment required for demo eligibility and prize claiming; payments track requires HSP.

---

## 1. HSP (HashKey Settlement Platform) — what the payments track must do

### What HSP is
HashKey Group's settlement platform for stablecoin/tokenized-asset payments. Its public doc home
is **HashFans**: https://www.hashfans.io/docs — the doc index has a full HSP chapter list
("What is HSP", "What is a Payment Mandate?", "Create Your First Payment Mandate", "Gateway",
"MCP", "Master Account", "Order Lifecycle", "Payment Lifecycle", …). ⚠️ The HashFans doc *bodies*
are client-rendered and could not be fetched as text in this pass — the mechanics below come from
AgentSettle's working code/config, cross-checked against the DoraHacks track text.

### What a payments-track project must do with HSP (per the rules)
From the DoraHacks page (LIVE-PARAMS.md §5): use **HSP's API** for agent-to-agent payments —
the Payment Agent takes the receiving agent's payment terms, **creates a Payment Mandate**,
**completes the wallet signature**, and uses **HSP's Gateway to verify and execute the on-chain
payment**. The Mumbai edition's coverage states the same flow: "leveraging the HSP API to
establish payment mandates based on conditions provided by recipient agents, complete wallet
signatures, and verify and execute on-chain payments via HSP's existing gateways"
(https://www.techflowpost.com/en-US/events/3332).

### What a Payment Mandate is, mechanically (from AgentSettle's live integration)
HSP's agent rail is **HashKey's MCP server (Streamable HTTP)**. One payment runs:

1. `get_chain_config` → `create_order` — creates a **one-time "cart" mandate** naming the payee
   (the receiving agent's terms become an HSP order).
2. `get_order` — a human confirms `merchant_name`, then `pay_to`, then the payer, one at a time,
   no defaults.
3. `prepare_payment` — returns **EIP-712 data to sign**: an **EIP-3009 `TransferWithAuthorization`**
   struct. The client verifies before signing: correct struct, chain and token from
   `get_chain_config`, from the confirmed payer to the confirmed `pay_to`, exactly
   `token_total_raw`, at most price + 10%, validity at most 1 hour.
4. Human approves → the payer **signs locally with its own key (the key never goes to the
   server)** → a second approval before the signature leaves the process.
5. `finalize_payment` → `submit_payment` — submits the mandate unchanged; **the HSP gateway
   broadcasts the transfer on-chain** (the payer pays no gas).
6. `query_payment` — polled every 15 s until `payment-safe` / `payment-finalized` /
   `payment-failed`; reports `attribution_verified`.

So: **a Payment Mandate = a single-use, signed EIP-3009 transfer authorization created against
an HSP order, binding payer, payee, token, exact amount and a short validity window, which the
HSP Gateway then executes on-chain.** (AgentSettle README, "HSP rail" section.)

### API access route — the important part
There are **two rails**, with very different access:

| Rail | Endpoint | Credentials |
|---|---|---|
| **HSP Agentic Payment (MCP)** — the hackathon rail | `https://mcp-qa.hashkeymerchant.com/`, network `hashkey-testnet` (fallback: `base-sepolia`) | **None.** AgentSettle's `.env.example` states verbatim: "no credentials: HSP holds app key and secret." Anyone can connect an MCP client to the QA server. |
| **HSP REST rail = HashKey Merchant API** | QA gateway `https://merchant-qa.hashkeymerchant.com` | **Merchant registration required:** you generate a merchant private key yourself, but the **app-key and app-secret are issued from the HashKey merchant console** (AgentSettle `docs/hsp/REGISTRATION.md`, referenced in their `.env.example`). |

**Plain statement:** for the hackathon, **no company account and no manual application are
needed** — the agentic-payment MCP QA server is open and credential-free. The REST merchant API
*does* require merchant-console onboarding (HashKey issues app key/secret), and production
(mainnet) HSP merchant access is a business-onboarding process, not a self-serve key portal —
no public production signup was found. AgentSettle treated the REST rail as "off the critical
path"; their submission ran on the MCP rail.

### Sandbox / test environment
**Yes — the QA MCP server above is the sandbox.** It runs on **HashKey Chain testnet (chain
133)** with a testnet USDC (AgentSettle README: the buyer wallet "needs testnet USDC `0x8FE3…`
first" — the full address is returned by `get_chain_config` at runtime; this refines
LIVE-PARAMS.md §3, which found no *published* testnet USDC — the HSP chain config is where it
lives). Separately, HashKey directs hackathon teams to test USDC payments on **Ethereum Sepolia
with Circle's USDC** (faucet.circle.com) — AgentSettle `.env.example` comment: "Ethereum Sepolia:
where HashKey asks hackathon teams to test USDC payments."

Reality check from AgentSettle's own status line: *"HSP Agentic Payment integration is built and
tested. Its first QA payment is pending HashKey testnet USDC"* — i.e., even the team that built
it ran HSP on **testnet QA**, while their **mainnet** artifacts were their own x402 facilitator
(live on eip155:177/133, https://facilitator.ultravioletadao.xyz/supported) and their receipt
contract. That is the pattern the rules actually reward: **HSP mandate flow demonstrated on the
QA/testnet rail + your own contract deployed on mainnet.**

Docs/links:
- HashFans docs (HSP manual, top menu): https://www.hashfans.io/docs
- Working open-source integration to copy patterns from: https://github.com/0xultravioleta/agentsettle-hsk
- HSP MCP QA endpoint: https://mcp-qa.hashkeymerchant.com/
- Merchant API QA gateway: https://merchant-qa.hashkeymerchant.com

---

## 2. Mainnet deployment cost (chain 177)

- **Chain ID 177**; RPC **https://mainnet.hsk.xyz**; explorers **https://hashkey.blockscout.com**
  and https://explorer.hsk.xyz (LIVE-PARAMS.md §1; AgentSettle `.env.example`/README).
- **Gas price basis (measured, live mainnet project):** Avow's published mainnet cost breakdown
  uses **500 gwei**: first contract deployment **2.09M gas ≈ $0.10**; a grade-posting tx 0.15M gas
  ≈ $0.007; a swap+note 0.54M gas ≈ $0.023 (at HSK $0.087) —
  https://golden0kamia.github.io/avow/blog/gas-costs.html
- **HSK price, 23 Nov 2026: ≈ $0.081** (DefiLlama token data; aggregators $0.080–0.082).

### Estimate for RelicAgent
| Action | Gas (est.) | HSK @ 500 gwei | USD @ $0.081 |
|---|---|---|---|
| Deploy RelicSettle (small escrow) | 1.2–2.0M | 0.6–1.0 HSK | **$0.05–0.08** |
| Deploy MockHSK (if needed on mainnet) | ~0.8–1.2M | 0.4–0.6 HSK | $0.03–0.05 |
| Each demo tx (create / release / refund) | 0.1–0.3M | 0.05–0.15 HSK | $0.005–0.02 |

**Total mainnet on-chain spend: well under $0.25**, including retries. The gas is not the
problem; acquiring a small amount of HSK is the only friction (below).

### Mainnet faucet / hackathon grant
- The official faucet is **testnet only** (https://faucet.hskchain.net/faucet — 1 testnet HSK /
  address / 24h; LIVE-PARAMS.md correction, claim already done 23 Nov).
- **No mainnet faucet and no hackathon mainnet-HSK grant were found** in the DoraHacks page,
  HashFans, official docs, or web search. The organizer states it charges no fees, but provides
  no gas. **Plan on self-funding a few dollars of HSK.**

### Realistic routes to obtain HSK
- HSK trades as **HSK/USDT** on KuCoin, Gate.io, MEXC, HTX, BingX and HashKey Global, and
  **HSK/USD** on Kraken and HashKey Exchange. **No direct HSK/INR pair was found** — the
  realistic India route is: buy USDT via an INR on-ramp/P2P → swap to HSK → withdraw.
- ⚠️ **Withdrawal-network gotcha:** on several venues HSK is an **ERC-20 on Ethereum**;
  withdrawing on Ethereum gives you ERC-20 HSK, **not** gas on chain 177. Withdraw only where
  the venue offers the **HashKey Chain** network for HSK (HashKey's own exchanges do; verify
  the network selector elsewhere before sending), or bridge afterwards.
- All of these venues require KYC. Exchange minimums/withdrawal fees mean buying **~$5–10
  worth** is the practical minimum, even though the deployment itself costs cents.

---

## 3. Track comparison

**AI Agent Trading track** (DoraHacks page, via LIVE-PARAMS.md §5): build an AI agent for
automated trading on a DEX **such as HSKSwap** (app: https://app.hskswap.com/) — market
monitoring, on-chain data analysis, autonomous order execution, arbitrage/spread spotting,
**strict risk controls / stop-loss**, and a conversational interface for positions and PnL, with
the strategy logic, risk controls and data sources explained. The chain-wide rules still apply:
the project's contract(s) must be deployed on **mainnet (177)** for demo eligibility/prizes.
There is **no HSP requirement** on this track — but also no shortcut: it needs a working DEX
integration (no official HSKSwap SDK/API docs were found in this pass), price data, and a
strategy engine, executed against HashKey Chain's thin DEX liquidity.

**Verdict — stay on Agent Payments & A2A Settlement.** RelicAgent is already a guardrailed
agent-payment toolkit with a tested escrow contract, and HSP's mandate flow is the same shape
as its own design: per-payment caps, a bound payee, and human approval before any signature —
AgentSettle layered exactly that caps pattern (0.50 USDC/tx, 5 USDC/day, refuse-before-signing)
on top of HSP and it carried a payments-track submission. The feared blocker — HSP access —
turns out to be a credential-free QA MCP server on testnet, and the mainnet rule is satisfied
by deploying RelicSettle on chain 177 for under a quarter. The trading track would mean
building a second, new product (DEX integration, feeds, strategy/risk engine) in the ~10 days
left and throwing away a finished, desk-verified build. Recommended shape: payments track;
HSP mandate flow via the MCP QA rail on testnet (Ethereum Sepolia USDC as HashKey's own
suggested fallback); RelicSettle deployed on mainnet; the escrow's release/refund path as the
settlement story the mandate pays into.

---

## Open items / caveats
- HashFans HSP doc bodies (incl. "Create Your First Payment Mandate") are client-rendered and
  were not text-fetchable in this pass; the mandate mechanics above are from a working
  integration's code and config, not from HashKey's prose docs.
- The full testnet USDC address (0x8FE3…) is only obtainable at runtime from the MCP server's
  `get_chain_config` — pin it during the first HSP rehearsal run.
- The 500 gwei gas basis is one live project's measured figure (Avow); even at 10× that gas
  price the deployment stays under ~$1, so the conclusion is insensitive to the exact price.
- Whether judges require the HSP flow itself on mainnet (vs. testnet QA + mainnet contract)
  is not stated on the DoraHacks page; the AgentSettle precedent (testnet HSP + mainnet
  contracts) is the only demonstrated interpretation.
