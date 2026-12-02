'use strict';

/**
 * Intent templates and the local goal parser.
 *
 * The toolkit deliberately does NOT call an external LLM. A goal is matched
 * locally against a fixed set of intent templates; each template declares
 * the parameters it needs and the plan shape it produces. This keeps the
 * agent's behaviour predictable and auditable — a judge (or a user) can
 * read this file and know every kind of task the agent can ever plan.
 *
 * Supported goal phrasings (case-insensitive):
 *   "Pay agent 0x... 250 USDT for data feed, expires in 2 days"
 *   "Pay agent 0x... 100 USDC"                       (defaults: 7-day expiry)
 *   "Release settlement 0"
 *   "Refund settlement 1"
 *   "Check my settlements" / "Show my settlements"
 */

const DEFAULT_EXPIRY_DAYS = 7;

const TEMPLATES = [
  {
    id: 'pay',
    label: 'Settle with a payee agent',
    example: 'Pay agent 0x0000000000000000000000000000000000000001 250 USDT for data feed, expires in 2 days',
    description:
      'Create an escrowed settlement for a payee agent: approve, fund the escrow, then release on delivery or refund under the escrow rule.',
    params: ['payee', 'amount', 'token'],
  },
  {
    id: 'release',
    label: 'Release a settlement',
    example: 'Release settlement 0',
    description: 'Release an escrowed settlement to its payee agent (payer only, before expiry).',
    params: ['settlementId'],
  },
  {
    id: 'refund',
    label: 'Refund a settlement',
    example: 'Refund settlement 1',
    description: 'Refund an escrowed settlement back to the payer agent under the escrow rule.',
    params: ['settlementId'],
  },
  {
    id: 'settlements',
    label: 'Check settlements',
    example: 'Check my settlements',
    description: 'Read-only report of settlements and balances. Moves no funds.',
    params: [],
  },
];

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

function isAddress(s) {
  return typeof s === 'string' && ADDRESS_RE.test(s);
}

function toAmount(s) {
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Parse a natural-language-style goal into a structured intent.
 * Returns { intent, params } or throws with a human-readable reason.
 */
function parseGoal(text) {
  if (typeof text !== 'string' || text.trim() === '') {
    throw new Error('Goal is empty. Try one of the template examples.');
  }
  const t = text.trim();

  let m = t.match(
    /^pay\s+agent\s+(0x[0-9a-fA-F]{40})\s+([\d.]+)\s+([A-Za-z]+)(?:\s+for\s+(.+?))?(?:,?\s+expires\s+in\s+(\d+)\s+days?)?$/i
  );
  if (m) {
    const amount = toAmount(m[2]);
    if (amount === null) throw new Error('Payment amount must be a positive number.');
    return {
      intent: 'pay',
      params: {
        payee: m[1],
        amount,
        token: m[3].toUpperCase(),
        purpose: (m[4] || 'agent services').trim(),
        expiryDays: m[5] !== undefined ? Number(m[5]) : DEFAULT_EXPIRY_DAYS,
      },
    };
  }

  m = t.match(/^release\s+settlement\s+(\d+)$/i);
  if (m) {
    return { intent: 'release', params: { settlementId: Number(m[1]) } };
  }

  m = t.match(/^refund\s+settlement\s+(\d+)$/i);
  if (m) {
    return { intent: 'refund', params: { settlementId: Number(m[1]) } };
  }

  if (/^(check|show|view|list)\s+(my\s+)?settlements?$/i.test(t)) {
    return { intent: 'settlements', params: {} };
  }

  throw new Error(
    'Goal did not match any intent template. Supported: pay agent, release settlement, refund settlement, check settlements.'
  );
}

/**
 * Build a structured intent directly (used by programmatic callers and by
 * tests). Validates the same rules as parseGoal.
 */
function buildIntent(intent, params) {
  const tpl = TEMPLATES.find((x) => x.id === intent);
  if (!tpl) throw new Error(`Unknown intent template: ${intent}`);
  const p = { ...params };
  for (const key of tpl.params) {
    if (p[key] === undefined || p[key] === '') {
      throw new Error(`Intent "${intent}" is missing parameter "${key}".`);
    }
  }
  if (p.amount !== undefined) {
    p.amount = Number(p.amount);
    if (!Number.isFinite(p.amount) || p.amount <= 0) {
      throw new Error('Amount must be a positive number.');
    }
  }
  if (p.token !== undefined) p.token = String(p.token).toUpperCase();
  if (p.payee !== undefined && !isAddress(p.payee)) {
    throw new Error('Payee must be a valid 0x address (40 hex characters).');
  }
  if (p.settlementId !== undefined) {
    p.settlementId = Number(p.settlementId);
    if (!Number.isInteger(p.settlementId) || p.settlementId < 0) {
      throw new Error('Settlement id must be a non-negative integer.');
    }
  }
  if (intent === 'pay') {
    if (p.purpose === undefined || p.purpose === '') p.purpose = 'agent services';
    if (p.expiryDays === undefined) p.expiryDays = DEFAULT_EXPIRY_DAYS;
    p.expiryDays = Number(p.expiryDays);
    if (!Number.isInteger(p.expiryDays) || p.expiryDays <= 0) {
      throw new Error('Expiry must be a positive whole number of days.');
    }
  }
  return { intent, params: p };
}

module.exports = { TEMPLATES, DEFAULT_EXPIRY_DAYS, parseGoal, buildIntent, isAddress };
