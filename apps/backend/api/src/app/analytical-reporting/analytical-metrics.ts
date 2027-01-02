import { Counter, Gauge, register } from 'prom-client';

/**
 * What the analytical cube reports about its freshness (AUDIT-003, phase 7 signals).
 *
 * The facts are maintained by triggers, so in a healthy system the hourly check finds nothing.
 * These series turn "the cube is current" into something an alert can be written against:
 *
 *   - `analytics_fact_drift_rows_total` grows when the check finds rows the triggers missed;
 *   - `analytics_fact_check_last_success_timestamp_seconds` stops moving when the check itself
 *     stops running or keeps failing — `time() - it > 7200` is the staleness alert;
 *   - `analytics_fact_check_failures_total` counts the companies whose check or repair failed.
 *
 * No organization label: one series per tenant grows without bound. Which company drifted is in
 * the structured log written next to the increment.
 */
function metric<T>(name: string, create: () => T): T {
  return (register.getSingleMetric(name) as T | undefined) ?? create();
}

export const analyticalFactDriftRows = metric(
  'analytics_fact_drift_rows_total',
  () =>
    new Counter({
      name: 'analytics_fact_drift_rows_total',
      help: 'Analytical fact rows found out of step with the ledger by the hourly check, then repaired',
      labelNames: ['kind'],
    }),
);

export const analyticalFactRepairs = metric(
  'analytics_fact_repairs_total',
  () =>
    new Counter({
      name: 'analytics_fact_repairs_total',
      help: 'Companies whose analytical facts the hourly check had to rebuild',
    }),
);

export const analyticalFactCheckFailures = metric(
  'analytics_fact_check_failures_total',
  () =>
    new Counter({
      name: 'analytics_fact_check_failures_total',
      help: 'Companies whose analytical freshness check or repair failed',
    }),
);

export const analyticalFactLastCheck = metric(
  'analytics_fact_check_last_success_timestamp_seconds',
  () =>
    new Gauge({
      name: 'analytics_fact_check_last_success_timestamp_seconds',
      help: 'When the hourly analytical freshness check last completed for every company without a failure',
    }),
);
