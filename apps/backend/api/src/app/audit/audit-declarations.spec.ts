import * as path from 'node:path';
import { DataSource, EntityMetadata } from 'typeorm';
import { auditDeclarationOf } from './audited.decorator';
import { DomainSettingsEntity } from '../shared/settings/domain-settings.entity';
import { OrganizationSettings } from '../organizations/entities/organization-settings.entity';

/**
 * The gate of AUDIT-009: what must be audited says so on the entity, and nothing drops out.
 *
 *  1. Every domain's settings entity is audited (inherited from `DomainSettingsEntity`), and so is
 *     `organization_settings`: a configuration change always leaves a trail.
 *  2. Every table the subscriber audited by name before the declarations is still audited: the
 *     floor only rises.
 *  3. An entity that holds money — a decimal column named like an amount — declares either way:
 *     `@Audited()`, or `@NotAudited('why')` (a document's line, a derived figure, a trail of its own).
 *     A new financial table cannot be created without someone deciding.
 *
 * Reads the real entity metadata, by glob, the way the CLI data source does; opens no connection.
 */

/** The hand-written list the subscriber kept until AUDIT-009 — the floor. */
const FORMERLY_LISTED = [
  'vendor_bills', 'vendor_payment', 'vendor_debit_note', 'payment_batches', 'invoices', 'customer_payments',
  'customers', 'quotes', 'suppliers', 'products', 'inventory_adjustments', 'bank_accounts', 'bank_transfers',
  'bank_statements', 'bank_transactions', 'reconciliation_rules', 'fixed_asset', 'budgets', 'budget_lines',
  'payroll_runs', 'employees', 'employee_compensations', 'payroll_concepts', 'payroll_statutory_contributions',
  'payroll_statutory_references', 'payroll_income_tax_brackets', 'organization_settings',
  'tenant_withholding_regimes', 'workflow_definitions', 'accounting_periods', 'ledgers', 'number_series',
  'number_series_counters', 'roles', 'user_branch_access', 'branches', 'organization_domains', 'taxes',
  'tax_jurisdictions', 'accounts', 'journals', 'payment_methods', 'banks', 'price_lists', 'purchase_requisitions',
  'purchase_orders', 'purchase_order_receipts', 'warehouses', 'pos_shifts', 'pos_sales', 'document_nodes',
];

const MONEY_COLUMN = /(amount|total|balance|cost|price|subtotal|debit|credit|value|salary|fee)/i;

function isMoney(metadata: EntityMetadata): boolean {
  return metadata.columns.some(
    (c) => ['decimal', 'numeric'].includes(String(c.type)) && MONEY_COLUMN.test(c.databaseName),
  );
}

describe('audit declarations (AUDIT-009)', () => {
  let entities: EntityMetadata[];

  beforeAll(async () => {
    const dataSource = new DataSource({
      type: 'postgres',
      entities: [path.join(__dirname, '..', '**', '*.entity.{js,ts}')],
    });
    await (dataSource as unknown as { buildMetadatas(): Promise<void> }).buildMetadatas();
    entities = dataSource.entityMetadatas.filter((m) => typeof m.target === 'function' && m.tableType !== 'view');
  }, 120_000);

  it('audits every configuration entity', () => {
    const configuration = entities.filter(
      (m) => (m.target as { prototype: unknown }).prototype instanceof DomainSettingsEntity || m.target === OrganizationSettings,
    );
    expect(configuration.length).toBeGreaterThanOrEqual(9);
    const unaudited = configuration.filter((m) => auditDeclarationOf(m.target)?.audited !== true).map((m) => m.tableName);
    expect(unaudited).toEqual([]);
  });

  it('still audits every table the subscriber audited by name', () => {
    const audited = new Set(entities.filter((m) => auditDeclarationOf(m.target)?.audited).map((m) => m.tableName));
    expect(FORMERLY_LISTED.filter((t) => !audited.has(t))).toEqual([]);
  });

  it('makes every entity that holds money declare whether it is audited', () => {
    const undeclared = entities.filter((m) => isMoney(m) && !auditDeclarationOf(m.target)).map((m) => m.tableName).sort();
    expect(undeclared).toEqual([]);
  });
});
