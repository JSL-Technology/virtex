import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A till's cash over or short reaches the books (audit 2026-11-07, INV-03).
 *
 * Cashing up a shift computed the expected drawer, recorded what was counted and the difference,
 * and posted nothing: a drawer counted 1,150 against 1,172 expected left the cash account 22 above
 * the money in it, for ever. The close now posts the difference against «Faltantes y sobrantes de
 * caja» (`AccountRole.CASH_OVER_SHORT`), and a difference above the company's threshold is closed
 * by a supervisor.
 *
 *  - `organization_settings.default_cash_over_short_account_id`: the account, constrained like the
 *    excise one (`ON DELETE SET NULL`), and `pos_cash_variance_approval_threshold`, whole units of
 *    the base currency, null for no limit.
 *  - Companies that already exist get the account their opening plan now carries (5160, beside
 *    inventory adjustments), named in every language the product speaks as a new company's plan
 *    names it (`AccountNameTranslations1789810000000`), under the same parent, from the date that
 *    account takes effect; on a code their own chart already uses, the next free one up to 5199.
 *    Their settings point at it.
 *  - `pos_shifts.variance_journal_entry_id`: the entry the close posted.
 *  - Both foreign keys join two tenant tables, so both carry the same-tenant guard (migration
 *    SameTenantReferences): a company's settings cannot name another company's account, nor its
 *    shift another company's entry, even for a writer the row-level policies do not bind.
 *
 * Idempotent.
 */
const GUARDED: ReadonlyArray<[table: string, constraint: string]> = [
  ['organization_settings', 'FK_organization_settings_cash_over_short'],
  ['pos_shifts', 'FK_pos_shifts_variance_journal_entry'],
];

export class PosCashVariance1790130000000 implements MigrationInterface {
  name = 'PosCashVariance1790130000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "organization_settings"
        ADD COLUMN IF NOT EXISTS "default_cash_over_short_account_id" uuid,
        ADD COLUMN IF NOT EXISTS "pos_cash_variance_approval_threshold" integer`);
    await q.query(`ALTER TABLE "organization_settings" DROP CONSTRAINT IF EXISTS "CHK_organization_settings_pos_cash_variance_threshold"`);
    await q.query(`
      ALTER TABLE "organization_settings"
        ADD CONSTRAINT "CHK_organization_settings_pos_cash_variance_threshold"
          CHECK ("pos_cash_variance_approval_threshold" IS NULL OR "pos_cash_variance_approval_threshold" >= 0)`);
    await q.query(`ALTER TABLE "organization_settings" DROP CONSTRAINT IF EXISTS "FK_organization_settings_cash_over_short"`);
    await q.query(`
      ALTER TABLE "organization_settings"
        ADD CONSTRAINT "FK_organization_settings_cash_over_short"
          FOREIGN KEY ("default_cash_over_short_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`);

    // The plan names this account alike in every market, so every company gets the same three
    // names, whichever is its books language. A literal: a migration does not read the code.
    const name = `jsonb_build_object('es', 'Faltantes y Sobrantes de Caja', 'en', 'Cash Over and Short', 'pt', 'Quebras de Caixa')`;
    // Beside inventory adjustments — the expense group of each tenant's tree, wherever it hangs —
    // or beside cost of goods sold in a chart that has no adjustments account.
    await q.query(`
      WITH sibling AS (
        SELECT DISTINCT ON (a."organization_id") a."organization_id", a."parent_id", a."effective_from"
          FROM "accounts" a
         WHERE a."system_role" IN ('INVENTORY_ADJUSTMENT', 'COST_OF_GOODS_SOLD')
         ORDER BY a."organization_id", (a."system_role" = 'INVENTORY_ADJUSTMENT') DESC
      ), missing AS (
        SELECT s.*, ${name} AS "name"
          FROM sibling s
         WHERE NOT EXISTS (
           SELECT 1 FROM "accounts" a WHERE a."organization_id" = s."organization_id" AND a."system_role" = 'CASH_OVER_SHORT'
         )
      ), coded AS (
        SELECT m.*, (
          SELECT MIN(c)::text FROM generate_series(5160, 5199) AS c
           WHERE NOT EXISTS (SELECT 1 FROM "accounts" x WHERE x."organization_id" = m."organization_id" AND x."code" = c::text)
        ) AS "code"
          FROM missing m
      ), inserted AS (
        INSERT INTO "accounts"
          ("name", "type", "category", "nature", "isActive", "isPostable", "isSystemAccount",
           "parent_id", "organization_id", "system_role", "version", "code", "effective_from")
        SELECT c."name", 'EXPENSE'::accounts_type_enum, 'OPERATING_EXPENSE'::accounts_category_enum,
               'DEBIT'::accounts_nature_enum, true, true, false,
               c."parent_id", c."organization_id", 'CASH_OVER_SHORT', 1, c."code", c."effective_from"
          FROM coded c
         WHERE c."code" IS NOT NULL
        RETURNING "id", "code"
      )
      INSERT INTO "account_segments" ("order", "value", "account_id")
      SELECT 0, "code", "id" FROM inserted`);

    await q.query(`
      UPDATE "organization_settings" s
         SET "default_cash_over_short_account_id" = a."id"
        FROM "accounts" a
       WHERE a."organization_id" = s."organization_id"
         AND a."system_role" = 'CASH_OVER_SHORT'
         AND s."default_cash_over_short_account_id" IS NULL`);

    await q.query(`ALTER TABLE "pos_shifts" ADD COLUMN IF NOT EXISTS "variance_journal_entry_id" uuid`);
    await q.query(`ALTER TABLE "pos_shifts" DROP CONSTRAINT IF EXISTS "FK_pos_shifts_variance_journal_entry"`);
    await q.query(`
      ALTER TABLE "pos_shifts"
        ADD CONSTRAINT "FK_pos_shifts_variance_journal_entry"
          FOREIGN KEY ("variance_journal_entry_id") REFERENCES "journal_entries"("id") ON DELETE SET NULL`);

    // Installs the guard on every eligible foreign key that lacks it, these two among them.
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const [table, constraint] of GUARDED) {
      await q.query(`
        DO $$ BEGIN
          EXECUTE format('DROP TRIGGER IF EXISTS %I ON "${table}"', 'tg_same_tenant_' || substr(md5('${constraint}'), 1, 24));
        END $$`);
    }
    await q.query(`ALTER TABLE "pos_shifts" DROP CONSTRAINT IF EXISTS "FK_pos_shifts_variance_journal_entry"`);
    await q.query(`ALTER TABLE "pos_shifts" DROP COLUMN IF EXISTS "variance_journal_entry_id"`);
    await q.query(`ALTER TABLE "organization_settings" DROP CONSTRAINT IF EXISTS "FK_organization_settings_cash_over_short"`);
    await q.query(`ALTER TABLE "organization_settings" DROP CONSTRAINT IF EXISTS "CHK_organization_settings_pos_cash_variance_threshold"`);
    await q.query(`
      ALTER TABLE "organization_settings"
        DROP COLUMN IF EXISTS "default_cash_over_short_account_id",
        DROP COLUMN IF EXISTS "pos_cash_variance_approval_threshold"`);
    // Only an account nothing was ever posted to: one with entries is the books' history.
    await q.query(`
      DELETE FROM "accounts" a
       WHERE a."system_role" = 'CASH_OVER_SHORT'
         AND NOT EXISTS (SELECT 1 FROM "journal_entry_lines" l WHERE l."account_id" = a."id")`);
  }
}
