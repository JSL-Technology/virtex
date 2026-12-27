/**
 * What the server can send somebody to: a record, a piece of work or a screen, by its NAME.
 *
 * The server says WHAT something is —`{ type: 'invoice', id }`— and never where it opens. It used to
 * write the client's addresses by hand, about a hundred of them, and nobody found out when one of
 * them stopped existing: «Revisar» did nothing, the approver of an entry read «Page not found», and
 * eleven help articles sent people to screens that had moved (audit V-34).
 *
 * This is the only place that knows the address of each one. The client opens them through its
 * `Destinations` service, and the server reads it only to write an absolute link in an e-mail. What
 * is stored —a notice, a mail that was read, the run of a process— stores the name, so moving a
 * screen also mends the notices of last year.
 *
 * - `:id` is the record's identifier. An address without it takes none.
 * - An address that starts with `#` opens over whatever is on screen, as settings do.
 * - No company in it: the client adds the one the person is working in.
 *
 * Two tests hold it: every address belongs to a screen the client declares, and every query
 * parameter it names is one that screen reads (`destinations.spec.ts`, in the client). And
 * `npm run verify:destinations` fails if the server writes an address of its own again.
 */
export const DESTINATIONS = {
  // ── Records ────────────────────────────────────────────────────────────────────────────────
  invoice: '/invoices/:id',
  credit_note: '/invoices/:id',
  debit_note: '/invoices/:id',
  quote: '/quotes/:id/edit',
  customer: '/contacts/customers/:id/edit',
  /** A receipt is read in the list of receipts: it has no screen of its own. */
  customer_payment: '/customer-receipts',
  supplier: '/contacts/suppliers/:id/edit',
  purchase_requisition: '/purchasing/requisitions/:id/edit',
  purchase_order: '/purchasing/orders/:id/edit',
  goods_receipt: '/purchasing/receipts/:id',
  vendor_bill: '/accounts-payable/:id',
  vendor_debit_note: '/accounts-payable/debit-notes/:id',
  payment_batch: '/accounts-payable/payments/:id',
  product: '/inventory/products/:id/edit',
  inventory_adjustment: '/inventory/adjustments/:id',
  stock_transfer: '/inventory/transfers/:id',
  journal_entry: '/accounting/journal-entries/:id/edit',
  audit_adjustment: '/accounting/audit-adjustments/:id',
  fixed_asset: '/accounting/fixed-assets/:id',
  payroll_run: '/payroll/runs/:id',
  workflow_definition: '/workflows/:id/edit',
  workflow_instance: '/workflow-instances/:id',

  // ── Work that waits for somebody ───────────────────────────────────────────────────────────
  /** A request is decided in the approvals inbox, whichever document it is about. */
  approval_request: '/approvals',
  workflow_task: '/workflow-tasks?task=:id',
  collection_draft: '/collections?draft=:id',
  /** What an AI agent proposes, for a person to confirm or reject. */
  ai_proposal: '/ai/proposals/:id',
  collect_invoice: '/customer-receipts/new?invoiceId=:id',
  pay_vendor_bill: '/accounts-payable/payments/new?billId=:id',
  /** A reopening is asked for, and decided, on the list of periods. */
  accounting_period: '/accounting/periods',
  period_close: '/accounting/closing/checklist?period=:id',

  // ── Screens ────────────────────────────────────────────────────────────────────────────────
  home: '/overview',
  invoices: '/invoices',
  collections: '/collections',
  vendor_bills: '/accounts-payable',
  new_vendor_bill: '/accounts-payable/new',
  payment_batches: '/accounts-payable/payments',
  new_product: '/inventory/products/new',
  stock: '/inventory/stock',
  stock_forecast: '/inventory/predictions',
  cash_forecast: '/accounting/treasury/cash-flow',
  bank_reconciliation: '/accounting/reconciliation',
  /** `:id` is the month the budget was exceeded in, `YYYY-MM`. */
  budget_variance: '/accounting/variance-analysis?from=:id&to=:id',
  general_ledger: '/accounting/general-ledger',
  ledgers: '/accounting/ledgers',
  journals: '/accounting/journals',
  taxes: '/masters/taxes',
  exchange_rates: '/masters/currencies/exchange-rates',
  audit_adjustments: '/accounting/audit-adjustments',
  trial_balance: '/reports/financial-statements/trial-balance',
  income_statement: '/reports/financial-statements/income-statement',
  anomalies: '/reports/anomalies',
  data_quality: '/reports/data-quality',
  manager_report: '/reports/manager-report?id=:id',
  manager_reports: '/reports/manager-report',
  /** Where a person lets an external agent in, or does not. */
  agent_consent: '/oauth/consent',

  // ── Settings ───────────────────────────────────────────────────────────────────────────────
  settings_my_profile: '#settings/my-profile',
  settings_account_security: '#settings/account-security',
  settings_company: '#settings/profile',
  settings_billing: '#settings/billing',
  settings_users: '#settings/users',
  settings_integrations: '#settings/integrations',
  settings_ai: '#settings/ai',
  /** Ranges, certificate and electronic regime: each market has its own section, and settings opens that one. */
  settings_fiscal_documents: '#settings/fiscal',
  settings_tax_jurisdictions: '#settings/tax-jurisdictions',
  settings_accounting_policies: '#settings/accounting-policies',
  settings_default_accounts: '#settings/default-accounts',
  /** The accounts inventory posts to, within the default accounts. */
  settings_inventory_accounts: '#settings/default-accounts/inventory',
} as const satisfies Readonly<Record<string, `/${string}` | `#${string}`>>;

export type DestinationType = keyof typeof DESTINATIONS;

/** The ones that name one record: without its identifier there is nothing to open. */
export type RecordDestinationType = {
  [T in DestinationType]: (typeof DESTINATIONS)[T] extends `${string}:id${string}` ? T : never;
}[DestinationType];

/**
 * What to open. Anything that already carries `type` and `id` —the record a mail produced, the
 * subject of a process— is one, with whatever else it says about itself.
 */
export type Destination =
  | { readonly type: RecordDestinationType; readonly id: string }
  | { readonly type: Exclude<DestinationType, RecordDestinationType>; readonly id?: string | null };

export function isDestinationType(type: unknown): type is DestinationType {
  return typeof type === 'string' && Object.prototype.hasOwnProperty.call(DESTINATIONS, type);
}

/** Whether this kind of destination opens one record, and so needs its identifier. */
export function opensOneRecord(type: DestinationType): type is RecordDestinationType {
  return DESTINATIONS[type].includes(':id');
}

/**
 * What was stored or typed, as a destination; null when it is none. A name this version does not
 * know —a notice from a newer one— leads nowhere and says so, instead of to a broken page.
 */
export function asDestination(type: unknown, id?: unknown): Destination | null {
  if (!isDestinationType(type)) return null;
  const given = typeof id === 'string' && id.trim() ? id.trim() : null;
  if (opensOneRecord(type)) return given ? { type, id: given } : null;
  return { type, ...(given ? { id: given } : {}) } as Destination;
}

/** Its address in the client, without the company. */
export function destinationAddress(destination: Destination): string {
  return DESTINATIONS[destination.type].replaceAll(':id', encodeURIComponent(destination.id ?? ''));
}
