/**
 * Every kind of record the audit trail names, and nothing else.
 *
 * The trail took any string, and the screen looked its name up by composing a key: thirty-odd kinds
 * —orders, employees, roles, warehouses— had none, and whoever audited the company read them in
 * English or as a table's name. The list is what the writers are typed with (`AuditedRecord`) and what
 * the catalogue is asked for (`settings.security.entity.<name>`), so a new kind without its text in
 * the three languages does not pass CI.
 */
export const AUDITED_RECORDS = [
  // Payables and purchasing
  'vendor_bills',
  'vendor_payment',
  'vendor_debit_note',
  'payment_batches',
  'suppliers',
  'purchase_requisitions',
  'purchase_orders',
  'purchase_order_receipts',
  // Receivables and sales
  'invoices',
  'customer_payments',
  'customers',
  'quotes',
  'price_lists',
  // Inventory
  'products',
  'inventory_adjustments',
  'warehouses',
  // The point of sale
  'pos_shifts',
  'pos_sales',
  'pos_signing_devices',
  'pos_offline_policies',
  // Treasury
  'bank_accounts',
  'bank_transfers',
  'bank_statements',
  'bank_transactions',
  'banks',
  'payment_methods',
  'reconciliation_rules',
  'tenant_exchange_rates',
  'exchange_rate_feeds',
  // Accounting
  'accounts',
  'accounting_periods',
  'budgets',
  'budget_lines',
  'fiscal_years',
  'fixed_asset',
  'journal_entries',
  'journals',
  'ledgers',
  'balance_sheet',
  'cash_flow_statement',
  'general_ledger',
  'income_statement',
  'trial_balance',
  // Taxes and fiscal documents
  'document_sequences',
  'fiscal_archive',
  'fiscal_return',
  'taxes',
  'tax_jurisdictions',
  'tenant_withholding_regimes',
  // People and payroll
  'employees',
  'employee_compensation',
  'employee_compensations',
  'employee_pii',
  'payroll',
  'payroll_concepts',
  'payroll_income_tax_brackets',
  'payroll_runs',
  'payroll_severance',
  'payroll_statutory_contributions',
  'payroll_statutory_references',
  // The company, who enters it and what is decided in it
  'ai_organization_settings',
  'api_keys',
  'approval_requests',
  'branches',
  'document_nodes',
  'organization',
  'organization_domains',
  'organization_settings',
  'roles',
  'session',
  'user',
  'user_branch_access',
  'user_security',
  'webhook_endpoints',
  'workflow_definitions',
] as const;

/**
 * How earlier versions named some of them. Nothing writes these any more, and the trail is never
 * rewritten: a row of three years ago is still read, so its name stays.
 */
export const FORMERLY_AUDITED_RECORDS = [
  'bank_account',
  'bank_transfer',
  'customer',
  'customer_payment',
  'customer_payment_line',
  'dgii_report',
  'fiscal_submission',
  'fixed_asset_depreciation',
  'intercompany_transaction',
  'inventory_adjustment',
  'invoice',
  'journal_entry',
  'journal_entry_line',
  'mx_electronic_accounting',
  'opportunity',
  'organizations',
  'payment_batch',
  'payroll_run',
  'pos_sale',
  'purchase_order',
  'purchase_order_receipt',
  'purchase_requisition',
  'quote',
  'supplier',
  'tss_autodeterminacion',
  'tss_novedades',
  'tss_suir',
  'vendor_bill',
] as const;

/** The four written as a class, not as a table. The screen brings both to the same form. */
type AuditedClass = 'Organization' | 'Session' | 'User' | 'UserSecurity';

/** `mcp_tool:<name>` is a question an outside assistant asked. */
export type AuditedRecord = (typeof AUDITED_RECORDS)[number] | AuditedClass | `mcp_tool:${string}`;
