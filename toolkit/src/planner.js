'use strict';

const { CHAIN, CONTRACTS, SAMPLE_PRICES_USD, DEFAULT_GUARDRAILS, HSP } = require('./config');
const { validatePlan } = require('./guardrails');

let planCounter = 0;

function usd(token, amount) {
  const price = SAMPLE_PRICES_USD[token];
  return price === undefined ? 0 : price * amount;
}

function fmt(n) {
  return Number(n).toLocaleString('en-US', { maximumFractionDigits: 6 });
}

/**
 * The planner: turns a structured intent into an ordered, explained plan.
 *
 * Every step carries a plain-language explanation generated from the actual
 * numbers, so a human approving the plan can see *why* each step exists and
 * *what* it will do before anything moves. Value-moving steps are flagged
 * `requiresApproval` per the guardrail policy; read/gas steps are not.
 *
 * The plan is validated by the guardrails before it is returned — a plan
 * always leaves this function with per-step guardrail verdicts attached.
 *
 * Settlement rail (options.rail, or params.rail; default 'escrow'):
 *  - 'escrow' — the RelicSettle contract rail: approve → create-settlement.
 *  - 'hsp'    — the HSP Payment Mandate rail (payments-track requirement):
 *               chain config → create order → prepare + verify the EIP-3009
 *               authorization → sign locally → submit to the HSP Gateway.
 *               Only the 'pay' intent has an HSP shape; release/refund are
 *               escrow operations and always use the escrow rail.
 */
function buildPlan(intentObj, state, policy = DEFAULT_GUARDRAILS, audit = null, options = {}) {
  const { intent, params } = intentObj;
  const rail = options.rail || params.rail || 'escrow';
  if (rail !== 'escrow' && rail !== 'hsp') {
    throw new Error(`Unknown settlement rail "${rail}" — expected "escrow" or "hsp".`);
  }
  const steps = [];
  const add = (step) => {
    step.id = `step-${steps.length + 1}`;
    step.requiresApproval = step.kind === 'value' && policy.requireApprovalForValueSteps;
    steps.push(step);
    return step;
  };
  const balanceOf = (token) => state.balances[token] ?? 0;
  const findSettlement = (id) => state.settlements.find((s) => s.id === id);

  let counterparty = null;

  if (intent === 'pay') {
    const { payee, amount, token, purpose, expiryDays } = params;
    counterparty = payee;
    const value = usd(token, amount);
    add({
      kind: 'read', type: 'check-balance', contract: CONTRACTS.tokens[token] || null,
      label: `Check ${token} balance`,
      explanation: `Read the payer agent's ${token} balance on HashKey Chain testnet to confirm it holds at least ${fmt(amount)} ${token} before escrowing. Current sample balance: ${fmt(balanceOf(token))} ${token}.`,
      token, amount,
    });
    add({
      kind: 'read', type: 'validate-counterparty', contract: null,
      label: 'Validate counterparty',
      explanation: `Check that the payee agent ${payee} is well-formed and on the counterparty allowlist before it is used anywhere. Settling with an unlisted agent is how agent payments get drained.`,
      payee,
    });
    if (rail === 'hsp') {
      add({
        kind: 'read', type: 'hsp-chain-config', contract: null,
        label: 'Fetch HSP chain config',
        explanation: `Ask the HSP MCP server (network ${HSP.network}) for its chain config: the chain id, the settlement token address and its decimals are runtime facts returned by get_chain_config — they are never hardcoded, and the prepared authorization is later verified against exactly this config.`,
        token, amount,
      });
      add({
        kind: 'value', type: 'hsp-create-order', contract: null,
        label: `Create HSP payment mandate for ${fmt(amount)} ${token}`,
        explanation: `Create the one-time Payment Mandate on HSP: an order naming the payee agent ${payee} and the exact amount of ${fmt(amount)} ${token} (about $${fmt(value)} at sample prices) for "${purpose}". A human then confirms the merchant, payee and payer on the created order before anything is prepared. Creating the mandate moves no funds, but it commits the payment terms, so it is approval-gated like any value step.`,
        token, amount, payee, purpose, valueUsd: 0,
      });
      add({
        kind: 'read', type: 'hsp-prepare-payment', contract: null,
        label: 'Prepare and verify the payment authorization',
        explanation: `HSP prepares an EIP-712 authorization (an EIP-3009 TransferWithAuthorization) for the mandate. Before anything is signed, the toolkit verifies it against the confirmed order and the chain config: same chain, same token, from the payer to ${payee}, exactly the ordered amount (never above price + ${HSP.maxPriceTolerancePct}%), and a validity window of at most ${HSP.maxValiditySeconds / 60} minutes that has not expired. Any mismatch refuses the payment — nothing is signed.`,
        token, amount, payee,
      });
      add({
        kind: 'value', type: 'hsp-sign', contract: null,
        label: `Sign the ${fmt(amount)} ${token} authorization locally`,
        explanation: `Sign the verified authorization locally with the payer agent's key (read from an environment variable at runtime — the key never leaves this process and is never sent to HSP). The signature authorizes exactly ${fmt(amount)} ${token} to ${payee} inside the verified validity window, and nothing else. This step authorizes the funds, so it needs human approval.`,
        token, amount, payee, purpose, valueUsd: value,
      });
      add({
        kind: 'value', type: 'hsp-submit', contract: null,
        label: 'Submit the mandate to the HSP Gateway',
        explanation: `Finalize and submit the signed mandate: the HSP Gateway verifies it and broadcasts the transfer on-chain, so the payer agent pays no gas. The signature leaves this process only at this step, which is why it carries its own approval gate.`,
        token, amount, payee, valueUsd: 0,
      });
      add({
        kind: 'read', type: 'hsp-query-payment', contract: null,
        label: 'Confirm the payment settles',
        explanation: `Poll HSP's query_payment until the mandate reports payment-safe or payment-finalized (or payment-failed), and record the order id, payment status and transaction hash as the receipt.`,
        token, amount, payee,
      });
    } else {
    add({
      kind: 'gas', type: 'estimate-gas', contract: CONTRACTS.settlementEscrow,
      label: 'Estimate gas',
      explanation: `Estimate the combined gas cost of the token approval and the settlement creation on HashKey Chain, so the total cost of the task is visible up front.`,
    });
    add({
      kind: 'value', type: 'approve', contract: CONTRACTS.tokens[token] || null,
      label: `Approve escrow for ${fmt(amount)} ${token}`,
      explanation: `Grant the RelicSettle escrow permission to pull exactly ${fmt(amount)} ${token} from the payer agent. An approval is a permission grant, so it is approval-gated like any value step even though it moves $0 itself.`,
      token, amount, valueUsd: 0,
    });
    add({
      kind: 'value', type: 'create-settlement', contract: CONTRACTS.settlementEscrow,
      label: `Escrow ${fmt(amount)} ${token} for the payee agent`,
      explanation: `Create the settlement: ${fmt(amount)} ${token} (worth about $${fmt(value)} at sample prices) moves from the payer agent into the RelicSettle escrow for ${payee}, paying for "${purpose}", expiring in ${expiryDays} day${expiryDays === 1 ? '' : 's'}. The payee is paid only when the payer releases; until then the payer can refund, and after expiry anyone can. This step moves funds, so it needs human approval.`,
      token, amount, payee, purpose, expiryDays, valueUsd: value,
    });
    add({
      kind: 'read', type: 'verify', contract: CONTRACTS.settlementEscrow,
      label: 'Verify settlement escrowed',
      explanation: `Re-read the settlement from the escrow contract and confirm it shows ${fmt(amount)} ${token} escrowed for ${payee} with status Escrowed.`,
      token, amount, payee,
    });
    }
  }

  if (intent === 'release' || intent === 'refund') {
    const s = findSettlement(params.settlementId);
    if (!s) {
      throw new Error(
        `Settlement ${params.settlementId} does not exist in the current state (known ids: ${state.settlements.map((x) => x.id).join(', ') || 'none'}).`
      );
    }
    if (s.status !== 'Escrowed') {
      throw new Error(`Settlement ${s.id} is already ${s.status}; it cannot be ${intent}ed.`);
    }
    counterparty = s.payee;
    const value = usd(s.token, s.amount);
    add({
      kind: 'read', type: 'check-settlement', contract: CONTRACTS.settlementEscrow,
      label: `Read settlement ${s.id}`,
      explanation: `Read settlement ${s.id} from the escrow contract: ${fmt(s.amount)} ${s.token} escrowed for ${s.payee} ("${s.purpose}"), status ${s.status}. Confirm it is still Escrowed before acting.`,
      settlementId: s.id, token: s.token, amount: s.amount,
    });
    if (intent === 'release') {
      add({
        kind: 'gas', type: 'estimate-gas', contract: CONTRACTS.settlementEscrow,
        label: 'Estimate gas',
        explanation: `Estimate the gas cost of the release call on HashKey Chain.`,
      });
      add({
        kind: 'value', type: 'release', contract: CONTRACTS.settlementEscrow,
        label: `Release ${fmt(s.amount)} ${s.token} to the payee agent`,
        explanation: `Release settlement ${s.id}: the escrow pays ${fmt(s.amount)} ${s.token} (about $${fmt(value)} at sample prices) to ${s.payee} for "${s.purpose}". Only the payer can release, and only before expiry. This step moves funds, so it needs human approval.`,
        settlementId: s.id, token: s.token, amount: s.amount, payee: s.payee, valueUsd: value,
      });
    } else {
      add({
        kind: 'gas', type: 'estimate-gas', contract: CONTRACTS.settlementEscrow,
        label: 'Estimate gas',
        explanation: `Estimate the gas cost of the refund call on HashKey Chain.`,
      });
      add({
        kind: 'value', type: 'refund', contract: CONTRACTS.settlementEscrow,
        label: `Refund ${fmt(s.amount)} ${s.token} to the payer agent`,
        explanation: `Refund settlement ${s.id}: the escrow returns ${fmt(s.amount)} ${s.token} (about $${fmt(value)} at sample prices) to the payer agent, cancelling the payment for "${s.purpose}". The payer may refund at any time while escrowed; after expiry anyone may. This step moves funds, so it needs human approval.`,
        settlementId: s.id, token: s.token, amount: s.amount, payee: s.payee, valueUsd: value,
      });
    }
    add({
      kind: 'read', type: 'verify', contract: CONTRACTS.settlementEscrow,
      label: `Verify settlement ${intent === 'release' ? 'released' : 'refunded'}`,
      explanation: `Re-read settlement ${s.id} and confirm its status is now ${intent === 'release' ? 'Released' : 'Refunded'} and the escrow balance dropped by ${fmt(s.amount)} ${s.token}.`,
      settlementId: s.id, token: s.token, amount: s.amount,
    });
  }

  if (intent === 'settlements') {
    add({
      kind: 'read', type: 'list-settlements', contract: CONTRACTS.settlementEscrow,
      label: 'List settlements',
      explanation: `Read every settlement the payer agent has created from the escrow contract, with amounts, counterparties and statuses. This task is read-only: it moves no funds and needs no approvals.`,
    });
    add({
      kind: 'read', type: 'valuation', contract: null,
      label: 'Value balances and escrow',
      explanation: `Convert the wallet balances and the escrowed totals to USD at current prices, so the agent's exposure can be reviewed at a glance.`,
    });
  }

  if (steps.length === 0) {
    throw new Error(`No plan shape defined for intent "${intent}".`);
  }

  const plan = {
    id: `plan-${++planCounter}`,
    intent,
    params,
    counterparty,
    chain: CHAIN,
    rail: intent === 'pay' ? rail : 'escrow',
    hsp:
      intent === 'pay' && rail === 'hsp'
        ? { network: HSP.network, endpoint: HSP.mcpUrl }
        : undefined,
    mode: 'SIMULATED', // offline build: execution is always simulated
    steps,
    createdAt: new Date().toISOString(),
  };

  validatePlan(plan, policy, audit);

  if (audit) {
    audit.record('PLAN_CREATED', {
      planId: plan.id,
      intent,
      rail: plan.rail,
      steps: steps.length,
      totalValueUsd: plan.guardrails.totalValueUsd,
      blockedSteps: plan.guardrails.blockedSteps,
    });
  }

  return plan;
}

module.exports = { buildPlan };
