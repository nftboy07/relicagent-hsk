'use strict';

/**
 * Append-only audit log.
 *
 * Every meaningful event in the plan lifecycle is recorded here: plan
 * creation, guardrail blocks, approvals, executions and skips. The log is
 * the toolkit's accountability layer — a human reviewing a task afterwards
 * can reconstruct exactly what the agent planned, what the guardrails
 * stopped, what a human approved, and what actually executed. Entries are
 * never edited or removed, only appended.
 */
class AuditLog {
  constructor() {
    this.entries = [];
    this.seq = 0;
  }

  record(type, detail) {
    const entry = {
      seq: ++this.seq,
      at: new Date().toISOString(),
      type,
      detail,
    };
    this.entries.push(entry);
    return entry;
  }

  /** All entries, oldest first. Returns a copy so callers cannot mutate. */
  all() {
    return this.entries.map((e) => ({ ...e }));
  }

  byType(type) {
    return this.all().filter((e) => e.type === type);
  }
}

module.exports = { AuditLog };
