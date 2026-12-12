import { Gauge, register } from 'prom-client';

/**
 * What an operator must be paged for in the fiscal pipeline (audit 2026-12-12, operations): documents
 * the authority has not received, and how long the oldest has waited. A comprobante issued and never
 * transmitted is an infraction that grows by the hour; before these gauges it was visible only by
 * querying the database.
 *
 * Registered on prom-client's default registry, the one `/metrics` serves, once per process.
 */
function gauge(name: string, help: string, labelNames: string[]): Gauge<string> {
  const existing = register.getSingleMetric(name);
  if (existing) return existing as Gauge<string>;
  return new Gauge({ name, help, labelNames });
}

export const fiscalBacklog = gauge(
  'fiscal_submissions_backlog',
  'Fiscal documents not yet settled with the authority, by market and status (all tenants)',
  ['country', 'status'],
);

export const fiscalOldestPendingSeconds = gauge(
  'fiscal_submissions_oldest_pending_seconds',
  'Age of the oldest fiscal document the authority has not yet received, by market',
  ['country'],
);

/** Statuses that mean the authority does not hold, or has not decided on, the document. */
export const UNSETTLED_STATUSES = ['PENDING', 'NOT_CONFIGURED', 'SENT', 'CONTINGENCY', 'ERROR'] as const;
