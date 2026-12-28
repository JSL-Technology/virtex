import type { QueryRunner } from 'typeorm';

/**
 * Every address a notice was ever sent with, and what it was about. The group is the identifier.
 *
 * Frozen here on purpose: it reads what past versions wrote, not what the catalogue says today. The
 * two that never opened anything —an entry without `/accounting`, and one without `/edit`— are read
 * too, so those old notices open the entry they were always about.
 */
const ADDRESSES: ReadonlyArray<readonly [address: string, type: string]> = [
  ['^/invoices/([^/?#]+)$', 'invoice'],
  ['^/quotes/([^/?#]+)/edit$', 'quote'],
  ['^/accounts-payable/payments$', 'payment_batches'],
  ['^/accounts-payable/([0-9a-f-]{36})$', 'vendor_bill'],
  ['^/purchasing/orders/([^/?#]+)/edit$', 'purchase_order'],
  ['^/purchasing/requisitions/([^/?#]+)/edit$', 'purchase_requisition'],
  ['^(?:/accounting)?/journal-entries/([0-9a-f-]{36})(?:/edit)?$', 'journal_entry'],
  ['^/accounting/audit-adjustments$', 'audit_adjustments'],
  ['^/accounting/periods$', 'accounting_period'],
  ['^/accounting/closing/checklist\\?period=([^&#]+)$', 'period_close'],
  ['^/accounting/variance-analysis\\?from=([^&#]+)&to=.*$', 'budget_variance'],
  ['^/accounting/treasury/cash-flow$', 'cash_forecast'],
  ['^/approvals$', 'approval_request'],
  ['^/workflow-tasks\\?task=([^&#]+)$', 'workflow_task'],
  ['^/workflow-instances/([^/?#]+)$', 'workflow_instance'],
  ['^/payroll/runs/([^/?#]+)$', 'payroll_run'],
  ['^/collections$', 'collections'],
  ['^(?:/inventory)?/predictions$', 'stock_forecast'],
  ['^(?:/reports)?/anomalies$', 'anomalies'],
  ['^/reports/manager-report\\?id=([^&#]+)$', 'manager_report'],
  ['^(?:#|/)settings/users$', 'settings_users'],
  ['^(?:#|/)settings/ai$', 'settings_ai'],
];

/**
 * Names what the notices that only have an address are about. It can be run any number of times: the
 * migration that drops `link` runs it once more, for what the previous version wrote while both were up.
 */
export async function nameNoticeDestinations(q: QueryRunner): Promise<void> {
  await q.query(
    `UPDATE "notification" n
        SET "destination_type" = known.type,
            -- Without a group, PostgreSQL answers with the whole address.
            "destination_id" = CASE WHEN known.has_id THEN substring(n."link" FROM known.address) END
       FROM unnest($1::text[], $2::text[], $3::boolean[]) AS known(address, type, has_id)
      WHERE n."destination_type" IS NULL
        AND n."link" IS NOT NULL
        AND n."link" ~ known.address`,
    [ADDRESSES.map(([address]) => address), ADDRESSES.map(([, type]) => type), ADDRESSES.map(([address]) => address.includes('(['))],
  );
}
