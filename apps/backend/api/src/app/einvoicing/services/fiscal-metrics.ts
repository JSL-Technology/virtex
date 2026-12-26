import { Counter, Gauge, register } from 'prom-client';

/**
 * What an operator must be paged for in the fiscal pipeline (audit 2026-12-12, operations): documents
 * the authority has not received, and how long the oldest has waited. A comprobante issued and never
 * transmitted is an infraction that grows by the hour; before these gauges it was visible only by
 * querying the database.
 *
 * Registered on prom-client's default registry, the one `/metrics` serves, once per process. The
 * gauges describe the whole deployment: the reconcilers publish them by name through `ClusterGauges`,
 * and every replica answers with the same values.
 */
function gauge(name: string, help: string, labelNames: string[]): Gauge<string> {
  const existing = register.getSingleMetric(name);
  if (existing) return existing as Gauge<string>;
  return new Gauge({ name, help, labelNames });
}

gauge(
  'fiscal_submissions_backlog',
  'Fiscal documents not yet settled with the authority, by market and status (all tenants)',
  ['country', 'status'],
);

gauge(
  'fiscal_submissions_oldest_pending_seconds',
  'Age of the oldest fiscal document the authority has not yet received, by market',
  ['country'],
);

function counter(name: string, help: string, labelNames: string[]): Counter<string> {
  const existing = register.getSingleMetric(name);
  if (existing) return existing as Counter<string>;
  return new Counter({ name, help, labelNames });
}

/**
 * When the last pass ended. If this stops moving nothing is being transmitted, and every other gauge
 * here goes quiet instead of high.
 */
gauge('fiscal_reconciliation_last_finished_timestamp_seconds', 'When the last fiscal reconciliation pass ended (Unix time)', []);

/**
 * Times the exchange with an authority was suspended because it refused a company's credentials
 * (audit 2026-12-13, F-02). Every one is a company that cannot transmit until someone fixes its
 * delegation or certificate: an operator is paged for it.
 */
export const fiscalAuthoritySuspensions = counter(
  'fiscal_authority_suspensions_total',
  'Exchanges with the fiscal authority suspended after it refused the company credentials',
  ['country', 'environment'],
);

/**
 * Companies whose exchange with the authority is suspended now, by market and environment.
 * Published by the reconciler from `fiscal_regime_settings`.
 */
gauge(
  'fiscal_authority_suspended_companies',
  'Companies whose exchange with the fiscal authority is suspended for refused credentials',
  ['country', 'environment'],
);

/**
 * Documents the authority received and never decided on within the polling budget, which a person
 * has to look at (audit 2026-12-13, F-03): the status is no longer asked for automatically.
 */
gauge(
  'fiscal_submissions_review_required',
  'Fiscal documents whose verdict was not obtained within the polling budget and need a person',
  ['country'],
);

/**
 * Exchanges opened in the attempts ledger and never closed, older than any exchange can last
 * (audit 2026-12-13, H-02): a worker died, or its database write failed, between sending and
 * recording. The document is reconciled before any resend, but an operator should know it happened.
 */
gauge(
  'fiscal_submission_attempts_stale_open',
  'Exchanges with the fiscal authority opened and never closed (worker crash or failed write after the exchange)',
  ['country'],
);

/** Statuses that mean the authority does not hold, or has not decided on, the document. */
export const UNSETTLED_STATUSES = ['PENDING', 'NOT_CONFIGURED', 'SENT', 'CONTINGENCY', 'ERROR', 'UNKNOWN'] as const;

/**
 * Deliveries of filed documents to the buyers' receptors that are not done, by market and status
 * (audit 2026-12-12, N-01). `FAILED` and `NOT_RECEIVED` need a person; `PENDING` is the queue.
 */
gauge(
  'fiscal_counterparty_deliveries_open',
  'Deliveries to the buyer’s electronic receptor not yet settled, by market and status (all tenants)',
  ['country', 'status'],
);
