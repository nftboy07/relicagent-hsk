'use strict';

/**
 * Offline test suite for the HSP (HashKey Settlement Platform) mandate
 * rail — toolkit/src/hsp.js — plus the planner/executor rail wiring.
 * Run: node toolkit/test/hsp-tests.js
 *
 * Everything runs against a MOCK MCP transport serving canned tool
 * responses in the shapes the real QA server uses (field-name variants
 * included, to exercise the normalization layer). No network, no real
 * keys: the flow tests use a recording fake signer, and the env-signer
 * test uses the well-known throwaway key 0x…01 purely as a public test
 * vector for Keccak / address derivation / sign-and-recover.
 */

const assert = require('node:assert');

const { buildPlan } = require('../src/planner');
const { SimulatedExecutor } = require('../src/executor');
const { AuditLog } = require('../src/audit');
const { loadSampleState } = require('../src/sampleState');
const { parseGoal, buildIntent } = require('../src/intents');
const { AGENTS, DEFAULT_GUARDRAILS } = require('../src/config');
const {
  HspClient,
  runHspPayment,
  executeHspPlan,
  signerFromEnv,
  recoverTypedDataSigner,
  keccak256Hex,
  toRawUnits,
} = require('../src/hsp');

let passed = 0;
let failed = 0;
const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

/* ---------- fixtures ---------- */

const NOW = 1_800_000_000; // fixed clock for every flow test
const TOKEN = '0x8FE3000000000000000000000000000000000001'; // HSP testnet USDC (prefix 0x8FE3…, per HSP-AND-MAINNET.md)
const WRONG_TOKEN = '0xDEAD0000000000000000000000000000000000DE';
const TX_HASH = `0x${'ab'.repeat(32)}`;
const PAYER = AGENTS.payer;
const PAYEE = AGENTS.dataFeedProvider;
const ROGUE = '0xBAD0000000000000000000000000000000000BAD';
const ALL_STAGES = ['confirm-order', 'sign', 'submit'];

function makeMockSigner() {
  return {
    address: PAYER,
    calls: [],
    async signTypedData(typedData) {
      this.calls.push(typedData);
      return `0x${'cd'.repeat(65)}`;
    },
  };
}

/**
 * A mock MCP transport. `overrides.prepared` is merged into the canned
 * prepare_payment response; `overrides.chainConfig` into get_chain_config.
 * Responses deliberately mix camelCase and snake_case field names.
 */
function makeMockTransport(overrides = {}) {
  const calls = [];
  let orderAmount = null;
  const preparedBase = () => ({
    order_id: 'ord-123',
    chain_id: 133,
    token: TOKEN,
    domain: { name: 'USD Coin', version: '2', chainId: 133, verifyingContract: TOKEN },
    message: {
      from: PAYER,
      to: PAYEE,
      value: orderAmount,
      validAfter: NOW - 60,
      validBefore: NOW + 1800,
      nonce: `0x${'11'.repeat(32)}`,
    },
  });
  return {
    calls,
    async callTool(name, args = {}) {
      calls.push({ name, args });
      switch (name) {
        case 'get_chain_config':
          return {
            network: 'hashkey-testnet',
            chain_id: 133,
            token_address: TOKEN,
            token_symbol: 'USDC',
            token_decimals: 6,
            ...(overrides.chainConfig || {}),
          };
        case 'create_order':
          orderAmount = args.amount;
          return {
            order_id: 'ord-123',
            pay_to: args.payTo,
            merchant_name: 'Data Feed Agent',
            token_total_raw: args.amount,
            token: TOKEN,
            status: 'created',
          };
        case 'get_order':
          return {
            order_id: 'ord-123',
            pay_to: PAYEE,
            merchant_name: 'Data Feed Agent',
            token_total_raw: orderAmount,
            token: TOKEN,
            status: 'created',
          };
        case 'prepare_payment': {
          const base = preparedBase();
          const o = overrides.prepared || {};
          return { ...base, ...o, message: { ...base.message, ...(o.message || {}) }, domain: { ...base.domain, ...(o.domain || {}) } };
        }
        case 'finalize_payment':
          return { payment_id: 'pay-123', status: 'finalized' };
        case 'submit_payment':
          return { payment_id: 'pay-123', status: 'submitted', tx_hash: TX_HASH };
        case 'query_payment':
          return { status: 'payment-finalized', tx_hash: TX_HASH, attribution_verified: true };
        default:
          throw new Error(`Mock transport: unknown tool ${name}`);
      }
    },
  };
}

function baseFlow(overrides = {}) {
  const transport = overrides.transport || makeMockTransport(overrides.mock);
  const signer = overrides.signer || makeMockSigner();
  const audit = new AuditLog();
  const options = {
    transport,
    signer,
    payee: PAYEE,
    amount: 250, // human units → 250000000 raw at the config's 6 decimals
    amountUsd: 250,
    policy: { spendCapUsd: 1000, enforceAllowlist: true },
    approvals: ALL_STAGES,
    audit,
    sleep: async () => {},
    nowSeconds: NOW,
    ...overrides.options,
  };
  return { transport, signer, audit, options };
}

const toolNames = (transport) => transport.calls.map((c) => c.name);

/* ---------- 1. Happy path ---------- */

test('happy path: mandate completes, receipt carries order id + payment status', async () => {
  const { transport, signer, audit, options } = baseFlow();
  const result = await runHspPayment(options);
  assert.strictEqual(result.status, 'payment-finalized');
  const r = result.receipt;
  assert.strictEqual(r.label, 'HSP');
  assert.strictEqual(r.rail, 'hsp');
  assert.strictEqual(r.orderId, 'ord-123');
  assert.strictEqual(r.paymentId, 'pay-123');
  assert.strictEqual(r.paymentStatus, 'payment-finalized');
  assert.strictEqual(r.txHash, TX_HASH);
  assert.strictEqual(r.amountRaw, '250000000', 'human amount converted with runtime decimals');
  assert.strictEqual(r.payer, PAYER);
  assert.strictEqual(r.payee, PAYEE);
  assert.strictEqual(r.token, TOKEN);
  assert.strictEqual(signer.calls.length, 1, 'signed exactly once');
  assert.deepStrictEqual(toolNames(transport), [
    'get_chain_config', 'create_order', 'get_order', 'prepare_payment',
    'finalize_payment', 'submit_payment', 'query_payment',
  ]);
  const types = audit.all().map((e) => e.type);
  for (const t of ['HSP_CHAIN_CONFIG', 'HSP_ORDER_CREATED', 'HSP_ORDER_CONFIRMED', 'HSP_SIGNED', 'HSP_SUBMITTED', 'HSP_PAYMENT_FINALIZED']) {
    assert.ok(types.includes(t), `audit records ${t}`);
  }
});

/* ---------- 2. Verification refusals (never reach the signer) ---------- */

test('wrong-token authorization is refused before signing', async () => {
  const { transport, signer, audit, options } = baseFlow({ mock: { prepared: { token: WRONG_TOKEN } } });
  await assert.rejects(() => runHspPayment(options), /token .*chain config token|token/i);
  assert.strictEqual(signer.calls.length, 0, 'signer never invoked');
  assert.ok(!toolNames(transport).includes('finalize_payment'), 'nothing finalized');
  assert.ok(!toolNames(transport).includes('submit_payment'), 'nothing submitted');
  assert.ok(audit.all().some((e) => e.type === 'HSP_REFUSED'), 'refusal audited');
});

test('amount mismatch against the order is refused before signing', async () => {
  const { signer, options } = baseFlow({ mock: { prepared: { message: { value: '249000000' } } } });
  await assert.rejects(() => runHspPayment(options), /does not equal the order amount/);
  assert.strictEqual(signer.calls.length, 0);
});

test('expired validity window is refused before signing', async () => {
  const { signer, options } = baseFlow({
    mock: { prepared: { message: { validAfter: NOW - 1000, validBefore: NOW - 10 } } },
  });
  await assert.rejects(() => runHspPayment(options), /expired/);
  assert.strictEqual(signer.calls.length, 0);
});

test('validity window longer than one hour is refused before signing', async () => {
  const { signer, options } = baseFlow({
    mock: { prepared: { message: { validAfter: NOW - 60, validBefore: NOW + 7200 } } },
  });
  await assert.rejects(() => runHspPayment(options), /validity window/);
  assert.strictEqual(signer.calls.length, 0);
});

test('authorization paying a different payee is refused before signing', async () => {
  const { signer, options } = baseFlow({ mock: { prepared: { message: { to: ROGUE } } } });
  await assert.rejects(() => runHspPayment(options), /not the confirmed payee/);
  assert.strictEqual(signer.calls.length, 0);
});

/* ---------- 3. Preflight guardrails (server never contacted) ---------- */

test('over-cap payment is refused before any HSP call', async () => {
  const { transport, signer, options } = baseFlow({ options: { policy: { spendCapUsd: 100, enforceAllowlist: true } } });
  await assert.rejects(() => runHspPayment(options), /Spend cap exceeded/);
  assert.strictEqual(transport.calls.length, 0, 'no tool was called');
  assert.strictEqual(signer.calls.length, 0);
});

test('non-allowlisted payee is refused before any HSP call', async () => {
  const { transport, signer, options } = baseFlow({ options: { payee: ROGUE } });
  await assert.rejects(() => runHspPayment(options), /not on the counterparty allowlist/);
  assert.strictEqual(transport.calls.length, 0);
  assert.strictEqual(signer.calls.length, 0);
});

/* ---------- 4. Approval gates ---------- */

test('without the sign approval the flow pauses and never signs', async () => {
  const { transport, signer, options } = baseFlow({ options: { approvals: ['confirm-order', 'submit'] } });
  const result = await runHspPayment(options);
  assert.strictEqual(result.status, 'awaiting-approval');
  assert.strictEqual(result.stage, 'sign');
  assert.strictEqual(signer.calls.length, 0, 'unapproved payment is never signed');
  assert.ok(!toolNames(transport).includes('finalize_payment'));
  assert.ok(!toolNames(transport).includes('submit_payment'));
});

test('without the order confirmation the flow pauses before preparing', async () => {
  const { transport, signer, options } = baseFlow({ options: { approvals: [] } });
  const result = await runHspPayment(options);
  assert.strictEqual(result.status, 'awaiting-approval');
  assert.strictEqual(result.stage, 'confirm-order');
  assert.ok(!toolNames(transport).includes('prepare_payment'), 'nothing prepared before confirmation');
  assert.strictEqual(signer.calls.length, 0);
});

test('without the submit approval the signature never leaves the process', async () => {
  const { transport, signer, options } = baseFlow({ options: { approvals: ['confirm-order', 'sign'] } });
  const result = await runHspPayment(options);
  assert.strictEqual(result.status, 'awaiting-approval');
  assert.strictEqual(result.stage, 'submit');
  assert.strictEqual(signer.calls.length, 1, 'signing itself was approved and happened locally');
  assert.ok(!toolNames(transport).includes('finalize_payment'), 'signature was not sent');
  assert.ok(!toolNames(transport).includes('submit_payment'));
});

/* ---------- 5. Planner rail wiring ---------- */

const PAY_GOAL = `Pay agent ${AGENTS.dataFeedProvider} 250 USDT for data feed, expires in 2 days`;

test('planner defaults to the escrow rail (existing shape unchanged)', () => {
  const plan = buildPlan(parseGoal(PAY_GOAL), loadSampleState(), DEFAULT_GUARDRAILS, new AuditLog());
  assert.strictEqual(plan.rail, 'escrow');
  assert.deepStrictEqual(plan.steps.map((s) => s.type), [
    'check-balance', 'validate-counterparty', 'estimate-gas', 'approve', 'create-settlement', 'verify',
  ]);
});

test('planner with rail "hsp" plans the mandate flow', () => {
  const plan = buildPlan(parseGoal(PAY_GOAL), loadSampleState(), DEFAULT_GUARDRAILS, new AuditLog(), { rail: 'hsp' });
  assert.strictEqual(plan.rail, 'hsp');
  assert.strictEqual(plan.hsp.network, 'hashkey-testnet');
  assert.deepStrictEqual(plan.steps.map((s) => s.type), [
    'check-balance', 'validate-counterparty', 'hsp-chain-config', 'hsp-create-order',
    'hsp-prepare-payment', 'hsp-sign', 'hsp-submit', 'hsp-query-payment',
  ]);
  const sign = plan.steps.find((s) => s.type === 'hsp-sign');
  assert.strictEqual(sign.valueUsd, 250, 'the sign step carries the value for the spend cap');
  assert.strictEqual(plan.guardrails.totalValueUsd, 250, 'value is counted once, not per step');
  for (const s of plan.steps) {
    assert.ok(typeof s.explanation === 'string' && s.explanation.length > 30, `${s.type} explanation`);
  }
});

test('hsp plan for a rogue payee is guardrail-blocked like the escrow rail', () => {
  const plan = buildPlan(
    buildIntent('pay', { payee: ROGUE, amount: 100, token: 'USDT' }),
    loadSampleState(), DEFAULT_GUARDRAILS, new AuditLog(), { rail: 'hsp' }
  );
  for (const s of plan.steps.filter((x) => x.kind === 'value')) {
    assert.strictEqual(s.guardrail.status, 'blocked', `${s.type} blocked`);
  }
});

/* ---------- 6. Simulated executor on the HSP rail ---------- */

const hspPlan = () =>
  buildPlan(parseGoal(PAY_GOAL), loadSampleState(), DEFAULT_GUARDRAILS, new AuditLog(), { rail: 'hsp' });
const valueStepIds = (plan) => plan.steps.filter((s) => s.requiresApproval).map((s) => s.id);

test('simulated HSP execution issues receipts with order id + payment status', () => {
  const plan = hspPlan();
  const audit = new AuditLog();
  const exec = new SimulatedExecutor(loadSampleState(), audit);
  const { receipts } = exec.execute(plan, valueStepIds(plan));
  assert.strictEqual(receipts.length, 3, 'create-order + sign + submit receipts');
  for (const r of receipts) {
    assert.strictEqual(r.label, 'SIMULATED');
    assert.strictEqual(r.rail, 'hsp');
    assert.match(r.orderId, /^hsp-order-[0-9a-f]{12}$/);
  }
  assert.strictEqual(receipts.find((r) => r.stepType === 'hsp-create-order').paymentStatus, 'order-created');
  assert.strictEqual(receipts.find((r) => r.stepType === 'hsp-sign').paymentStatus, 'signed');
  assert.strictEqual(receipts.find((r) => r.stepType === 'hsp-submit').paymentStatus, 'payment-finalized');
});

test('simulated HSP execution without approvals moves nothing', () => {
  const plan = hspPlan();
  const exec = new SimulatedExecutor(loadSampleState(), new AuditLog());
  const { receipts, results } = exec.execute(plan, []);
  assert.strictEqual(receipts.length, 0);
  for (const s of plan.steps.filter((x) => x.kind === 'value')) {
    assert.strictEqual(results.find((r) => r.stepId === s.id).outcome, 'skipped-unapproved');
  }
});

/* ---------- 7. Plan runner (executeHspPlan) ---------- */

test('executeHspPlan runs an approved hsp plan end to end', async () => {
  const plan = hspPlan();
  const transport = makeMockTransport();
  const signer = makeMockSigner();
  const result = await executeHspPlan(plan, {
    transport,
    signer,
    approvals: valueStepIds(plan),
    audit: new AuditLog(),
    sleep: async () => {},
    nowSeconds: NOW,
  });
  assert.strictEqual(result.status, 'payment-finalized');
  assert.strictEqual(result.receipt.orderId, 'ord-123');
  assert.strictEqual(signer.calls.length, 1);
});

test('executeHspPlan refuses a guardrail-blocked plan without any HSP call', async () => {
  const plan = buildPlan(
    buildIntent('pay', { payee: ROGUE, amount: 100, token: 'USDT' }),
    loadSampleState(), DEFAULT_GUARDRAILS, new AuditLog(), { rail: 'hsp' }
  );
  const transport = makeMockTransport();
  const result = await executeHspPlan(plan, {
    transport, signer: makeMockSigner(), approvals: valueStepIds(plan), sleep: async () => {}, nowSeconds: NOW,
  });
  assert.strictEqual(result.status, 'blocked');
  assert.strictEqual(transport.calls.length, 0);
});

test('executeHspPlan with the sign step unapproved never signs', async () => {
  const plan = hspPlan();
  const signStep = plan.steps.find((s) => s.type === 'hsp-sign');
  const approvals = valueStepIds(plan).filter((id) => id !== signStep.id);
  const signer = makeMockSigner();
  const result = await executeHspPlan(plan, {
    transport: makeMockTransport(), signer, approvals, sleep: async () => {}, nowSeconds: NOW,
  });
  assert.strictEqual(result.status, 'awaiting-approval');
  assert.strictEqual(result.stage, 'sign');
  assert.strictEqual(signer.calls.length, 0);
});

/* ---------- 8. Local signer (public test vectors only) ---------- */

test('keccak-256 matches the canonical test vectors', () => {
  assert.strictEqual(
    keccak256Hex(Buffer.alloc(0)),
    '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470'
  );
  assert.strictEqual(
    keccak256Hex(Buffer.from('hello world')),
    '0x47173285a8d7341e5e972fc677286384f802f8ef42a5ec5f03bbfa254cb01fad'
  );
});

test('env signer derives the known address and its signatures recover to it', async () => {
  // Throwaway public test vector: private key 0x…01 (never a real wallet).
  const signer = signerFromEnv('TEST_KEY', { TEST_KEY: `0x${'00'.repeat(31)}01` });
  assert.strictEqual(signer.address, '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf');
  const typedData = {
    domain: { name: 'USD Coin', version: '2', chainId: 133, verifyingContract: TOKEN },
    types: {
      TransferWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    primaryType: 'TransferWithAuthorization',
    message: { from: signer.address, to: PAYEE, value: '250000000', validAfter: NOW - 60, validBefore: NOW + 1800, nonce: `0x${'11'.repeat(32)}` },
  };
  const signature = await signer.signTypedData(typedData);
  assert.match(signature, /^0x[0-9a-f]{130}$/);
  assert.strictEqual(recoverTypedDataSigner(typedData, signature), signer.address);
});

test('env signer refuses a missing key instead of inventing one', () => {
  assert.throws(() => signerFromEnv('DEFINITELY_UNSET_KEY', {}), /not set/);
});

/* ---------- 9. Amount conversion ---------- */

test('toRawUnits converts with runtime decimals and rejects excess precision', () => {
  assert.strictEqual(toRawUnits(250, 6), '250000000');
  assert.strictEqual(toRawUnits('0.5', 6), '500000');
  assert.strictEqual(toRawUnits('2', 18), '2000000000000000000');
  assert.throws(() => toRawUnits('1.0000001', 6), /more precision/);
});

/* ---------- runner ---------- */

(async () => {
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
      console.log(`  PASS  ${name}`);
    } catch (e) {
      failed++;
      console.error(`  FAIL  ${name}\n        ${e.message}`);
    }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
})();
