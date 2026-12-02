'use strict';

/**
 * Offline test suite for RelicAgent — the Crypto Relic agent payments &
 * settlement toolkit for HashKey Chain.
 * Run: npm test   (or: node toolkit/test/run-tests.js)
 * No network, no dependencies — Node built-ins only.
 */

const assert = require('node:assert');

const { TEMPLATES, parseGoal, buildIntent } = require('../src/intents');
const { buildPlan } = require('../src/planner');
const { validatePlan } = require('../src/guardrails');
const { SimulatedExecutor, LiveExecutor } = require('../src/executor');
const { AuditLog } = require('../src/audit');
const { loadSampleState } = require('../src/sampleState');
const {
  AGENTS,
  CONTRACT_ALLOWLIST,
  COUNTERPARTY_ALLOWLIST,
  DEFAULT_GUARDRAILS,
} = require('../src/config');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (e) {
    failed++;
    console.error(`  FAIL  ${name}\n        ${e.message}`);
  }
}

const stepTypes = (plan) => plan.steps.map((s) => s.type);
const valueStepIds = (plan) => plan.steps.filter((s) => s.requiresApproval).map((s) => s.id);
const freshPlan = (text) => {
  const audit = new AuditLog();
  const state = loadSampleState();
  const plan = buildPlan(parseGoal(text), state, DEFAULT_GUARDRAILS, audit);
  return { plan, state, audit };
};
const PAY_GOAL = `Pay agent ${AGENTS.dataFeedProvider} 250 USDT for data feed, expires in 2 days`;
const ROGUE = '0xBAD0000000000000000000000000000000000BAD';

/* ---------- 1. Intent parsing ---------- */

test('the brief example parses: payee, amount, token, purpose, expiry', () => {
  const { intent, params } = parseGoal(PAY_GOAL);
  assert.strictEqual(intent, 'pay');
  assert.strictEqual(params.payee, AGENTS.dataFeedProvider);
  assert.strictEqual(params.amount, 250);
  assert.strictEqual(params.token, 'USDT');
  assert.strictEqual(params.purpose, 'data feed');
  assert.strictEqual(params.expiryDays, 2);
});

test('pay goal without purpose/expiry falls back to the documented defaults', () => {
  const { params } = parseGoal(`Pay agent ${AGENTS.computeProvider} 100 USDC`);
  assert.strictEqual(params.purpose, 'agent services');
  assert.strictEqual(params.expiryDays, 7);
});

test('release and refund goals parse to settlement ids', () => {
  assert.deepStrictEqual(parseGoal('Release settlement 0'), { intent: 'release', params: { settlementId: 0 } });
  assert.deepStrictEqual(parseGoal('Refund settlement 1'), { intent: 'refund', params: { settlementId: 1 } });
});

test('settlements goal parses read-only', () => {
  assert.deepStrictEqual(parseGoal('Check my settlements'), { intent: 'settlements', params: {} });
});

test('unmatched goals and bad parameters are rejected', () => {
  assert.throws(() => parseGoal('Send money to the moon'), /did not match any intent template/);
  assert.throws(() => parseGoal(`Pay agent ${AGENTS.dataFeedProvider} -5 USDT`), /did not match|positive/);
  assert.throws(() => buildIntent('pay', { payee: 'not-an-address', amount: 5, token: 'USDT' }), /valid 0x address/);
});

test('every template is documented and buildIntent matches parseGoal shapes', () => {
  for (const tpl of TEMPLATES) assert.ok(tpl.id && tpl.example, `template ${tpl.id} is documented`);
  const viaText = buildPlan(parseGoal(PAY_GOAL), loadSampleState());
  const viaBuilder = buildPlan(
    buildIntent('pay', { payee: AGENTS.dataFeedProvider, amount: 250, token: 'USDT', purpose: 'data feed', expiryDays: 2 }),
    loadSampleState()
  );
  assert.deepStrictEqual(stepTypes(viaText), stepTypes(viaBuilder));
});

/* ---------- 2. Plan shape ---------- */

test('pay goal plans to the settlement shape (approve before create)', () => {
  const { plan } = freshPlan(PAY_GOAL);
  assert.deepStrictEqual(stepTypes(plan), [
    'check-balance', 'validate-counterparty', 'estimate-gas', 'approve', 'create-settlement', 'verify',
  ]);
  assert.strictEqual(plan.mode, 'SIMULATED');
  assert.strictEqual(plan.chain.chainId, 'TODO(live)');
  assert.strictEqual(plan.counterparty, AGENTS.dataFeedProvider);
});

test('every plan step carries a plain-language explanation from the numbers', () => {
  const { plan } = freshPlan(PAY_GOAL);
  for (const s of plan.steps) {
    assert.ok(typeof s.explanation === 'string' && s.explanation.length > 30, `${s.type} explanation`);
  }
  const create = plan.steps.find((s) => s.type === 'create-settlement');
  assert.match(create.explanation, /250 USDT/);
  assert.match(create.explanation, /data feed/);
  assert.match(create.explanation, /2 days/);
});

test('planning a release for an unknown settlement throws', () => {
  assert.throws(() => freshPlan('Release settlement 99'), /does not exist/);
});

/* ---------- 3. Spend cap ---------- */

test('spend cap blocks an oversized settlement step', () => {
  // 2,000 USDT = $2,000 at the sample price, above the $1,000 cap.
  const { plan } = freshPlan(`Pay agent ${AGENTS.dataFeedProvider} 2000 USDT for data feed`);
  const create = plan.steps.find((s) => s.type === 'create-settlement');
  assert.strictEqual(create.guardrail.status, 'blocked');
  assert.match(create.guardrail.reason, /Spend cap exceeded/);
  // The whole task is over the cap, so the $0 approve step is blocked too:
  // an approval for a settlement that can never be created must not execute.
  assert.strictEqual(plan.guardrails.blockedSteps, 2);
});

test('a cap-blocked step never executes, even when approved', () => {
  const { plan, state, audit } = freshPlan(`Pay agent ${AGENTS.dataFeedProvider} 2000 USDT for data feed`);
  const exec = new SimulatedExecutor(state, audit);
  const { receipts, results } = exec.execute(plan, valueStepIds(plan));
  assert.strictEqual(receipts.length, 0);
  const create = plan.steps.find((s) => s.type === 'create-settlement');
  assert.strictEqual(results.find((r) => r.stepId === create.id).outcome, 'blocked');
  assert.strictEqual(state.balances.USDT, 5000, 'balance untouched');
  assert.strictEqual(state.escrow.USDT, 100, 'escrow untouched');
});

test('a plan exactly at the cap is allowed', () => {
  const plan = buildPlan(
    buildIntent('pay', { payee: AGENTS.oracleProvider, amount: 1000, token: 'USDT' }),
    loadSampleState(),
    DEFAULT_GUARDRAILS,
    new AuditLog()
  );
  const create = plan.steps.find((s) => s.type === 'create-settlement');
  assert.strictEqual(create.guardrail.status, 'ok');
});

/* ---------- 4. Counterparty allowlist ---------- */

test('sample allowlist entries are format-valid addresses', () => {
  for (const a of [...CONTRACT_ALLOWLIST, ...COUNTERPARTY_ALLOWLIST]) {
    assert.match(a, /^0x[0-9a-f]{40}$/);
  }
});

test('a non-allowlisted counterparty is rejected at planning time', () => {
  const { plan } = freshPlan(`Pay agent ${ROGUE} 100 USDT for data feed`);
  const valueSteps = plan.steps.filter((s) => s.kind === 'value');
  assert.ok(valueSteps.length > 0);
  for (const s of valueSteps) {
    assert.strictEqual(s.guardrail.status, 'blocked', `${s.type} blocked`);
    assert.match(s.guardrail.reason, /not on the allowlist/);
  }
});

test('a non-allowlisted counterparty never executes, even when approved', () => {
  const { plan, state, audit } = freshPlan(`Pay agent ${ROGUE} 100 USDT for data feed`);
  const exec = new SimulatedExecutor(state, audit);
  const { receipts } = exec.execute(plan, valueStepIds(plan));
  assert.strictEqual(receipts.length, 0);
  assert.strictEqual(state.balances.USDT, 5000, 'balance untouched');
  assert.strictEqual(state.settlements.length, 2, 'no settlement created');
});

test('a step calling a non-allowlisted contract is rejected', () => {
  const { plan } = freshPlan(PAY_GOAL);
  plan.steps.find((s) => s.type === 'create-settlement').contract = ROGUE;
  validatePlan(plan, DEFAULT_GUARDRAILS, new AuditLog());
  const create = plan.steps.find((s) => s.type === 'create-settlement');
  assert.strictEqual(create.guardrail.status, 'blocked');
  assert.match(create.guardrail.reason, /not on the allowlist/);
});

/* ---------- 5. Approval gating ---------- */

test('execution without approval yields zero value-step receipts and moves nothing', () => {
  const { plan, state, audit } = freshPlan(PAY_GOAL);
  const exec = new SimulatedExecutor(state, audit);
  const { receipts, results } = exec.execute(plan, []);
  assert.strictEqual(receipts.length, 0);
  for (const s of plan.steps.filter((x) => x.kind === 'value')) {
    assert.strictEqual(results.find((r) => r.stepId === s.id).outcome, 'skipped-unapproved');
  }
  assert.strictEqual(state.balances.USDT, 5000, 'no funds moved');
  assert.strictEqual(state.escrow.USDT, 100, 'escrow unchanged');
  assert.strictEqual(state.settlements.length, 2, 'no settlement created');
});

test('read-only settlements plan executes fully with no approvals and no receipts', () => {
  const { plan, state, audit } = freshPlan('Check my settlements');
  assert.ok(plan.steps.every((s) => s.kind !== 'value' && s.requiresApproval === false));
  const exec = new SimulatedExecutor(state, audit);
  const { receipts, results } = exec.execute(plan, []);
  assert.strictEqual(receipts.length, 0);
  assert.ok(results.every((r) => r.outcome === 'executed'));
});

/* ---------- 6. Approved execution + audit ---------- */

test('execution with approval yields SIMULATED receipts, balances and a new escrowed settlement', () => {
  const { plan, state, audit } = freshPlan(PAY_GOAL);
  const exec = new SimulatedExecutor(state, audit);
  const { receipts } = exec.execute(plan, valueStepIds(plan));
  assert.strictEqual(receipts.length, 2, 'approve + create-settlement receipts');
  for (const r of receipts) {
    assert.strictEqual(r.label, 'SIMULATED');
    assert.match(r.txHash, /^0x[0-9a-f]{64}$/);
    assert.strictEqual(r.chainId, 'TODO(live)');
  }
  assert.strictEqual(state.balances.USDT, 4750, 'payer debited 250');
  assert.strictEqual(state.escrow.USDT, 350, 'escrow credited 250');
  const created = state.settlements[state.settlements.length - 1];
  assert.strictEqual(created.status, 'Escrowed');
  assert.strictEqual(created.amount, 250);
  assert.strictEqual(created.payee, AGENTS.dataFeedProvider);
});

test('audit log is complete for a planned + approved + executed task', () => {
  const { plan, state, audit } = freshPlan(PAY_GOAL);
  const exec = new SimulatedExecutor(state, audit);
  exec.execute(plan, valueStepIds(plan));
  const types = audit.all().map((e) => e.type);
  assert.ok(types.includes('PLAN_CREATED'));
  assert.ok(types.includes('STEP_APPROVED'));
  assert.ok(types.includes('STEP_EXECUTED'));
  assert.ok(types.includes('EXECUTION_FINISHED'));
  const seqs = audit.all().map((e) => e.seq);
  assert.deepStrictEqual(seqs, [...seqs].sort((a, b) => a - b), 'audit entries are ordered');
});

test('audit log records guardrail blocks and blocked executions', () => {
  const { plan, state, audit } = freshPlan(`Pay agent ${AGENTS.dataFeedProvider} 2000 USDT for data feed`);
  const exec = new SimulatedExecutor(state, audit);
  exec.execute(plan, valueStepIds(plan));
  const types = audit.all().map((e) => e.type);
  assert.ok(types.includes('GUARDRAIL_BLOCK'), 'block recorded at planning time');
  assert.ok(types.includes('STEP_BLOCKED'), 'block recorded at execution time');
});

test('approved release pays the payee out of escrow', () => {
  const { plan, state, audit } = freshPlan('Release settlement 0');
  const exec = new SimulatedExecutor(state, audit);
  const { receipts } = exec.execute(plan, valueStepIds(plan));
  assert.strictEqual(receipts.length, 1);
  assert.strictEqual(receipts[0].stepType, 'release');
  assert.strictEqual(state.escrow.USDT, 0, 'escrow emptied for USDT');
  assert.strictEqual(state.settlements[0].status, 'Released');
  assert.strictEqual(state.balances.USDT, 5000, 'payer wallet unchanged by release');
});

test('approved refund returns the escrowed funds to the payer', () => {
  const { plan, state, audit } = freshPlan('Refund settlement 1');
  const exec = new SimulatedExecutor(state, audit);
  const { receipts } = exec.execute(plan, valueStepIds(plan));
  assert.strictEqual(receipts.length, 1);
  assert.strictEqual(receipts[0].stepType, 'refund');
  assert.strictEqual(state.escrow.USDC, 0, 'escrow emptied for USDC');
  assert.strictEqual(state.balances.USDC, 1240, 'payer refunded 40 USDC');
  assert.strictEqual(state.settlements[1].status, 'Refunded');
});

/* ---------- 7. Live stub honesty ---------- */

test('live executor stub refuses to fabricate results', () => {
  assert.throws(() => new LiveExecutor().execute(), /TODO\(live\)/);
});

/* ---------- summary ---------- */

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
