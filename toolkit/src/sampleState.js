'use strict';

const { AGENTS, CHAIN } = require('./config');

/**
 * SAMPLE chain state for demo mode.
 *
 * Shape mirrors what the live adapters will return from HashKey Chain
 * testnet RPC reads (balances keyed by token symbol, settlements as the
 * escrow contract reports them), so the planner and executor run the exact
 * same code paths offline as they will live (TODO(live): swap
 * `loadSampleState` for RPC-backed reads — see README).
 *
 * This is sample data. It is not a real account and holds no real funds.
 */
function loadSampleState() {
  return {
    chain: CHAIN.name,
    chainId: CHAIN.chainId, // 133, pinned from the official docs (LIVE-PARAMS.md §1)
    wallet: AGENTS.payer, // SAMPLE payer agent
    balances: {
      USDT: 5000,
      USDC: 1200,
      HSK: 2000,
    },
    // Tokens currently held inside the settlement escrow (sample).
    escrow: {
      USDT: 100,
      USDC: 40,
      HSK: 0,
    },
    // Pre-existing sample settlements, as RelicSettle would report them.
    settlements: [
      {
        id: 0,
        payer: AGENTS.payer,
        payee: AGENTS.dataFeedProvider,
        amount: 100,
        token: 'USDT',
        purpose: 'data feed',
        expiryDays: 2,
        status: 'Escrowed',
      },
      {
        id: 1,
        payer: AGENTS.payer,
        payee: AGENTS.computeProvider,
        amount: 40,
        token: 'USDC',
        purpose: 'compute credits',
        expiryDays: 5,
        status: 'Escrowed',
      },
    ],
  };
}

module.exports = { loadSampleState };
