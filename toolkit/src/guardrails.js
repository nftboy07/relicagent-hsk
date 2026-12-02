'use strict';

const { CONTRACT_ALLOWLIST, COUNTERPARTY_ALLOWLIST } = require('./config');

/**
 * Guardrails — the toolkit's headline safety layer.
 *
 * Three independent checks run over every plan before anything may execute:
 *
 * 1. COUNTERPARTY ALLOWLIST — a settlement plan may only pay a payee agent
 *    on the allowlist. Every value-moving step of a plan whose counterparty
 *    is not allowlisted is blocked. This stops a manipulated plan from
 *    escrowing funds to an arbitrary agent.
 * 2. CONTRACT ALLOWLIST — a step may only call a contract on the allowlist.
 * 3. SPEND CAP — the total USD value of a task's value-moving steps may not
 *    exceed the per-task cap. If the task total is over the cap, EVERY
 *    value step in the plan is blocked: the step that crosses the cap gets
 *    the detailed reason, and the rest are blocked with it — an approval
 *    for a settlement that can never be created must not execute either.
 *
 * A fourth rule is enforced by the executor: HUMAN APPROVAL — value-moving
 * steps are flagged `requiresApproval` by the planner and are skipped
 * unless a human explicitly approved them.
 *
 * Validation annotates each step with `step.guardrail`:
 *   { status: 'ok' }                      — step may execute (subject to approval)
 *   { status: 'blocked', reason: '…' }    — step may NEVER execute in this plan
 *
 * Blocked is terminal for the plan: approval cannot override a block.
 */
function validatePlan(plan, policy, audit) {
  const contracts = new Set(CONTRACT_ALLOWLIST);
  const counterparties = new Set(COUNTERPARTY_ALLOWLIST);
  const totalValueUsd = plan.steps
    .filter((s) => s.kind === 'value')
    .reduce((sum, s) => sum + (s.valueUsd || 0), 0);
  let runningValueUsd = 0;

  const counterpartyBlocked =
    policy.enforceAllowlist &&
    plan.counterparty &&
    !counterparties.has(plan.counterparty.toLowerCase());

  for (const step of plan.steps) {
    step.guardrail = { status: 'ok' };

    if (counterpartyBlocked && step.kind === 'value') {
      step.guardrail = {
        status: 'blocked',
        reason: `Counterparty ${plan.counterparty} is not on the allowlist.`,
      };
    }

    if (step.guardrail.status === 'ok' && policy.enforceAllowlist && step.contract) {
      if (!contracts.has(step.contract.toLowerCase())) {
        step.guardrail = {
          status: 'blocked',
          reason: `Contract ${step.contract} is not on the allowlist.`,
        };
      }
    }

    if (step.kind === 'value' && step.guardrail.status === 'ok') {
      runningValueUsd += step.valueUsd || 0;
      if (runningValueUsd > policy.spendCapUsd) {
        step.guardrail = {
          status: 'blocked',
          reason:
            `Spend cap exceeded: this step would bring the task total to ` +
            `$${runningValueUsd.toFixed(2)}, above the $${policy.spendCapUsd.toFixed(2)} cap.`,
        };
      } else if (totalValueUsd > policy.spendCapUsd) {
        step.guardrail = {
          status: 'blocked',
          reason:
            `Spend cap exceeded: the task total of $${totalValueUsd.toFixed(2)} is above the ` +
            `$${policy.spendCapUsd.toFixed(2)} cap, so no value step in this plan may execute.`,
        };
      }
    }

    if (step.guardrail.status === 'blocked' && audit) {
      audit.record('GUARDRAIL_BLOCK', {
        planId: plan.id,
        stepId: step.id,
        stepType: step.type,
        reason: step.guardrail.reason,
      });
    }
  }

  plan.guardrails = {
    spendCapUsd: policy.spendCapUsd,
    totalValueUsd,
    blockedSteps: plan.steps.filter((s) => s.guardrail.status === 'blocked').length,
    enforceAllowlist: policy.enforceAllowlist,
    requireApprovalForValueSteps: policy.requireApprovalForValueSteps,
  };

  return plan;
}

module.exports = { validatePlan };
