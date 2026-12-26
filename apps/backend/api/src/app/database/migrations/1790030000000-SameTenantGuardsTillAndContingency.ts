import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The same-tenant guard on the foreign keys this branch added between tenant tables
 * (migration SameTenantReferences; `same-tenant-references.spec.ts`).
 *
 * The till's electronic documents (`fiscal_submissions.pos_sale_id`, `.pos_sale_return_id`), the
 * contingency a document was issued under (`fiscal_submissions.contingency_id`) and the till's
 * returns (`pos_sale_returns.pos_sale_id`, `.shift_id`, `.branch_id`) were created without it: a
 * row of one company could have pointed at another company's sale, shift or branch, which the
 * row-level policies alone do not prevent for a writer that bypasses them. Audit 2026-12-10.
 */
const GUARDED: ReadonlyArray<[table: string, constraint: string]> = [
  ['fiscal_submissions', 'FK_fiscal_submissions_pos_sale'],
  ['fiscal_submissions', 'FK_fiscal_submissions_pos_sale_return'],
  ['fiscal_submissions', 'FK_fiscal_submissions_contingency'],
  ['pos_sale_returns', 'FK_pos_sale_returns_sale'],
  ['pos_sale_returns', 'FK_pos_sale_returns_shift'],
  ['pos_sale_returns', 'FK_pos_sale_returns_branch'],
];

export class SameTenantGuardsTillAndContingency1790030000000 implements MigrationInterface {
  name = 'SameTenantGuardsTillAndContingency1790030000000';

  public async up(q: QueryRunner): Promise<void> {
    // Installs the guard on every eligible foreign key that lacks it; idempotent.
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const [table, constraint] of GUARDED) {
      await q.query(`
        DO $$ BEGIN
          EXECUTE format('DROP TRIGGER IF EXISTS %I ON "${table}"', 'tg_same_tenant_' || substr(md5('${constraint}'), 1, 24));
        END $$`);
    }
  }
}
