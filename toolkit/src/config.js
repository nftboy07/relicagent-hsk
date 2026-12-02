'use strict';

/**
 * Central configuration for RelicAgent — the Crypto Relic agent payments &
 * settlement toolkit for HashKey Chain (HSK Chain Horizon Hackathon,
 * track: Agent Payments & A2A Settlement).
 *
 * IMPORTANT — LIVE-WIRED (2 Dec 2026):
 * The escrow and token addresses below are the REAL HashKey Chain
 * testnet (chain 133) deployments from the 2 Dec 2026 deploy +
 * settlement rehearsal (see FLOW.md §§3–4 and LIVE-PARAMS.md):
 * RelicSettle (settlement escrow) and MockHSK (its settlement token).
 * The AGENTS below remain SAMPLE/demo agent addresses, plus the
 * rehearsal payee actually used in the live run. Prices are still
 * demo-mode samples; live mode must source them from a real feed.
 */

// HashKey Chain identifiers — testnet pinned from the official docs
// (LIVE-PARAMS.md §1): chain ID 133, native gas token HSK.
const CHAIN = {
  name: 'HashKey Chain Testnet',
  chainId: 133,
  currency: 'HSK',
};

// Deployed contract addresses (chain 133, deployed 2 Dec 2026).
const CONTRACTS = {
  settlementEscrow: '0x6c10de1271ec3ff15770c4b107075b9f29b81a79',
  tokens: {
    // MockHSK ("mHSK", 18 decimals) — the token RelicSettle escrows on
    // testnet. HashKey publishes no test USDT/USDC for chain 133
    // (LIVE-PARAMS.md §3), so the rehearsal settles in MockHSK.
    MHSK: '0xe7091e3aacc06e0a65a4ed8e15c7a752ae1f2d21',
  },
};

// The contract allowlist: the only contracts a plan step may touch.
// Derived from CONTRACTS so there is a single source of truth.
const CONTRACT_ALLOWLIST = [
  CONTRACTS.settlementEscrow,
  ...Object.values(CONTRACTS.tokens),
].map((a) => a.toLowerCase());

// Counterparty (payee agent) addresses. The first four are SAMPLE
// addresses — format-valid, NOT real accounts. rehearsalPayee is the
// exception: the real payee of the live testnet rehearsal. The
// counterparty allowlist is the toolkit's headline guardrail: a
// settlement plan may only pay an agent on this list.
const AGENTS = {
  payer: '0x00000000000000000000000000000000C0FFEE01',
  dataFeedProvider: '0xDA7A0000000000000000000000000000000000DA',
  computeProvider: '0xC09F0000000000000000000000000000000000C0',
  oracleProvider: '0x02AC000000000000000000000000000000000002',
  // The payee agent of the live 2 Dec 2026 testnet rehearsal (FLOW.md §4)
  // — a real chain-133 account that received the released settlement.
  rehearsalPayee: '0x0a036D003E7595eF535a4C72A696d85C797950B8',
};

// The counterparty allowlist: the only payee agents a plan may settle with.
const COUNTERPARTY_ALLOWLIST = [
  AGENTS.dataFeedProvider,
  AGENTS.computeProvider,
  AGENTS.oracleProvider,
  AGENTS.rehearsalPayee,
].map((a) => a.toLowerCase());

// SAMPLE prices in USD, used only to value plan steps against the spend cap
// in demo mode. Live mode must source prices from a real feed (TODO(live)).
const SAMPLE_PRICES_USD = {
  USDT: 1.0,
  USDC: 1.0,
  HSK: 0.15,
};

// Default guardrail policy. Callers may tighten these per task; the planner
// and executor always enforce the policy attached to the plan.
const DEFAULT_GUARDRAILS = {
  spendCapUsd: 1000, // max total USD value of value-moving steps per task
  requireApprovalForValueSteps: true, // human must approve each value step
  enforceAllowlist: true, // steps only touch allowlisted contracts/counterparties
};

// HSP (HashKey Settlement Platform) — the hackathon's required payment
// rail for the Agent Payments & A2A Settlement track. HSP's agent rail is
// an MCP server (Streamable HTTP). The QA endpoint below is the sandbox:
// it runs on HashKey Chain testnet and needs NO credentials (HSP holds the
// app key and secret server-side). The REST Merchant API is a different
// rail that requires merchant-console registration — it is NOT used here.
// Source: HSP-AND-MAINNET.md (mechanics pinned from a working integration).
const HSP = {
  mcpUrl: 'https://mcp-qa.hashkeymerchant.com/',
  network: 'hashkey-testnet', // HSP network name for HashKey Chain testnet (chain 133)
  fallbackNetwork: 'base-sepolia', // fallback network named by the HSP QA rail
  // Client-side verification limits, enforced before anything is signed:
  maxValiditySeconds: 3600, // an EIP-3009 authorization may live at most 1 hour
  maxPriceTolerancePct: 10, // prepared amount may not exceed the quoted price by more than this
  pollIntervalMs: 15000, // query_payment polling cadence (per the reference integration)
  pollMaxAttempts: 40, // stop polling after ~10 minutes
};

module.exports = {
  CHAIN,
  CONTRACTS,
  CONTRACT_ALLOWLIST,
  AGENTS,
  COUNTERPARTY_ALLOWLIST,
  SAMPLE_PRICES_USD,
  DEFAULT_GUARDRAILS,
  HSP,
};
