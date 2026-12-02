'use strict';

const crypto = require('node:crypto');
const { SAMPLE_PRICES_USD } = require('./config');

/**
 * Executors.
 *
 * SimulatedExecutor — the only executor in this offline build. It runs an
 * approved plan against the sample chain state and produces receipts that
 * are explicitly labelled SIMULATED, with pseudo transaction hashes derived
 * deterministically from the plan and step. It never touches a network and
 * never moves real funds. It simulates both rails: escrow plans against
 * the sample escrow state, and HSP plans as a mandate lifecycle (order →
 * sign → gateway-finalized) whose receipts carry the order id and payment
 * status. The LIVE HSP runner is separate: hsp.js executeHspPlan(), which
 * drives the real MCP flow with its own verification and approval gates.
 *
 * LiveExecutor — a documented stub (TODO(live)). It exists so the wiring
 * point is obvious, and it REFUSES to run: every method throws rather than
 * returning a fabricated result. A fake "live" receipt would be worse than
 * no receipt at all.
 */

function pseudoTxHash(planId, step) {
  const h = crypto
    .createHash('sha256')
    .update(`${planId}:${step.id}:${step.type}:${step.amount || ''}:${step.token || ''}:${step.settlementId ?? ''}`)
    .digest('hex');
  return `0x${h}`;
}

class SimulatedExecutor {
  constructor(state, audit) {
    this.state = state;
    this.audit = audit;
    this.name = 'SIMULATED';
  }

  /**
   * Execute a plan.
   * @param {object} plan - a plan returned by buildPlan (guardrail-validated)
   * @param {Iterable<string>} approvals - step ids the human approved
   * @returns {{receipts: object[], results: object[]}}
   *
   * Rules, in order, per step:
   *  - guardrail-blocked steps NEVER execute (approval cannot override);
   *  - value steps flagged requiresApproval are SKIPPED unless approved;
   *  - everything else executes against the sample state.
   */
  execute(plan, approvals = []) {
    const approved = new Set(approvals);
    const receipts = [];
    const results = [];
    const ctx = {}; // per-run scratch (e.g. the HSP order id threaded across steps)

    for (const step of plan.steps) {
      if (step.guardrail && step.guardrail.status === 'blocked') {
        results.push({ stepId: step.id, outcome: 'blocked', reason: step.guardrail.reason });
        this.audit.record('STEP_BLOCKED', { planId: plan.id, stepId: step.id, reason: step.guardrail.reason });
        continue;
      }

      if (step.requiresApproval && !approved.has(step.id)) {
        results.push({ stepId: step.id, outcome: 'skipped-unapproved' });
        this.audit.record('STEP_SKIPPED', {
          planId: plan.id, stepId: step.id, stepType: step.type,
          reason: 'Value-moving step was not approved by a human; skipped, never executed.',
        });
        continue;
      }

      if (step.requiresApproval) {
        this.audit.record('STEP_APPROVED', { planId: plan.id, stepId: step.id, stepType: step.type });
      }

      const effect = this.applyEffect(step, ctx);
      const result = { stepId: step.id, outcome: 'executed', detail: effect };

      if (step.kind === 'value') {
        const receipt = {
          label: 'SIMULATED',
          txHash: pseudoTxHash(plan.id, step),
          planId: plan.id,
          stepId: step.id,
          stepType: step.type,
          chain: plan.chain.name,
          chainId: plan.chain.chainId,
          contract: step.contract,
          valueUsd: step.valueUsd || 0,
          note: 'Simulated receipt from the offline executor. No real transaction was sent.',
        };
        if (step.type.startsWith('hsp-')) {
          // HSP rail receipts record the mandate's order id and the
          // payment status reached at this step, mirroring the live
          // HSP receipt shape in hsp.js.
          receipt.rail = 'hsp';
          receipt.orderId = ctx.hspOrderId;
          receipt.paymentStatus = ctx.hspPaymentStatus;
          receipt.note =
            'Simulated HSP receipt from the offline executor. No HSP order was created and no signature was produced.';
        }
        receipts.push(receipt);
        result.receipt = receipt;
      }

      results.push(result);
      this.audit.record('STEP_EXECUTED', {
        planId: plan.id, stepId: step.id, stepType: step.type, detail: effect,
      });
    }

    this.audit.record('EXECUTION_FINISHED', {
      planId: plan.id,
      receipts: receipts.length,
      executed: results.filter((r) => r.outcome === 'executed').length,
      skipped: results.filter((r) => r.outcome === 'skipped-unapproved').length,
      blocked: results.filter((r) => r.outcome === 'blocked').length,
    });

    return { receipts, results };
  }

  /** Apply a step's effect to the sample state; returns a human detail line. */
  applyEffect(step, ctx = {}) {
    const b = this.state.balances;
    const esc = this.state.escrow;
    switch (step.type) {
      case 'approve': {
        return `Simulated approval: the settlement escrow may pull up to ${step.amount} ${step.token}. No balance change.`;
      }
      case 'create-settlement': {
        b[step.token] = (b[step.token] || 0) - step.amount;
        esc[step.token] = (esc[step.token] || 0) + step.amount;
        const id = this.state.settlements.length;
        this.state.settlements.push({
          id,
          payer: this.state.wallet,
          payee: step.payee,
          amount: step.amount,
          token: step.token,
          purpose: step.purpose,
          expiryDays: step.expiryDays,
          status: 'Escrowed',
        });
        return `Simulated settlement #${id} created: -${step.amount} ${step.token} from the payer agent, +${step.amount} ${step.token} in escrow for ${step.payee} ("${step.purpose}").`;
      }
      case 'release': {
        const s = this.state.settlements.find((x) => x.id === step.settlementId);
        esc[s.token] = (esc[s.token] || 0) - s.amount;
        s.status = 'Released';
        return `Simulated release: settlement #${s.id} paid ${s.amount} ${s.token} from escrow to ${s.payee}.`;
      }
      case 'refund': {
        const s = this.state.settlements.find((x) => x.id === step.settlementId);
        esc[s.token] = (esc[s.token] || 0) - s.amount;
        b[s.token] = (b[s.token] || 0) + s.amount;
        s.status = 'Refunded';
        return `Simulated refund: settlement #${s.id} returned ${s.amount} ${s.token} from escrow to the payer agent.`;
      }
      case 'check-balance': {
        return `Read balance: ${b[step.token] ?? 0} ${step.token}.`;
      }
      case 'hsp-chain-config': {
        return 'Simulated HSP chain config: network hashkey-testnet, chain id and settlement token as get_chain_config would return them at runtime (SAMPLE values offline — the live config is fetched, never hardcoded).';
      }
      case 'hsp-create-order': {
        const h = crypto
          .createHash('sha256')
          .update(`hsp-order:${step.payee}:${step.amount}:${step.token}`)
          .digest('hex');
        ctx.hspOrderId = `hsp-order-${h.slice(0, 12)}`;
        ctx.hspPaymentStatus = 'order-created';
        return `Simulated HSP order ${ctx.hspOrderId} created: a one-time Payment Mandate naming ${step.payee} for ${step.amount} ${step.token} ("${step.purpose}"). No funds moved.`;
      }
      case 'hsp-prepare-payment': {
        return `Simulated prepare_payment: the EIP-3009 authorization matches the chain config, the confirmed order, the exact amount and a ≤1-hour validity window — all client-side verification checks pass on the sample data.`;
      }
      case 'hsp-sign': {
        ctx.hspPaymentStatus = 'signed';
        return `Simulated local signature: the payer agent signs the verified ${step.amount} ${step.token} authorization for ${step.payee}. Offline, this is a stand-in signature — no real key was used.`;
      }
      case 'hsp-submit': {
        ctx.hspPaymentStatus = 'payment-finalized';
        return `Simulated HSP Gateway submission: the gateway would broadcast the transfer for order ${ctx.hspOrderId || 'n/a'} on-chain; the payer pays no gas.`;
      }
      case 'hsp-query-payment': {
        return `Simulated query_payment: order ${ctx.hspOrderId || 'n/a'} reports payment-finalized.`;
      }
      case 'check-settlement': {
        const s = this.state.settlements.find((x) => x.id === step.settlementId);
        return `Read settlement #${s.id}: ${s.amount} ${s.token} for ${s.payee}, status ${s.status}.`;
      }
      case 'list-settlements': {
        const list = this.state.settlements
          .map((s) => `#${s.id} ${s.amount} ${s.token} → ${s.payee} [${s.status}]`)
          .join('; ');
        return `Settlements: ${list || 'none'}.`;
      }
      case 'valuation': {
        const bal = Object.entries(b).reduce((sum, [k, v]) => sum + v * (SAMPLE_PRICES_USD[k] || 0), 0);
        const escUsd = Object.entries(esc).reduce((sum, [k, v]) => sum + v * (SAMPLE_PRICES_USD[k] || 0), 0);
        return `Sample valuation: $${bal.toFixed(2)} in wallet, $${escUsd.toFixed(2)} in escrow, at sample prices.`;
      }
      default:
        return `Simulated step "${step.type}" completed.`;
    }
  }
}

/**
 * TODO(live): wire the real HashKey Chain executor here.
 *
 * Wiring checklist (see README "Going live"):
 *  - pin the HashKey Chain testnet chain ID, RPC URL and explorer from the
 *    official HashKey Chain documentation — none are guessed in this repo;
 *  - JSON-RPC client — eth_call for reads, eth_sendRawTransaction for
 *    approved value steps against the deployed RelicSettle contract;
 *  - signer key loaded from an environment variable / secret manager at
 *    runtime — never committed, never in this repo;
 *  - replace the SAMPLE addresses in config.js with the real testnet
 *    deployments and re-verify both allowlists;
 *  - receipts must carry the real tx hash returned by the node.
 *
 * Until that wiring exists, this class refuses to execute anything.
 */
class LiveExecutor {
  constructor() {
    this.name = 'LIVE';
  }

  execute() {
    throw new Error(
      'TODO(live): the live HashKey Chain executor is not wired in this offline build. ' +
        'Refusing to fabricate a result — use the SimulatedExecutor for the demo.'
    );
  }
}

module.exports = { SimulatedExecutor, LiveExecutor, pseudoTxHash };
