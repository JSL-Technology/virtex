import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * What happens to an asset's value after it is registered (audit 2026-11-07, FINB-16).
 *
 * The register knew an asset's acquisition, its depreciation and its disposal, and nothing in
 * between: a new engine fitted to a truck, or a machine whose market collapsed, could only be
 * booked by hand beside a register that kept valuing it as bought. Each is now an event of the
 * register — a document of its own, with the entry it posts:
 *
 * - `ADDITION` (IAS 16.13): a later cost that is part of the asset — capitalized like an
 *   acquisition, from the bill or the entry that brought it in, or posted here —, depreciated
 *   from the next month over what is left of the life, which it may extend;
 * - `IMPAIRMENT` (IAS 36.59): the carrying amount written down to the recoverable amount, the loss
 *   in the result, the depreciation after it on what is left;
 * - `IMPAIRMENT_REVERSAL` (IAS 36.117): written back up, never above what the asset would carry
 *   had it never been impaired.
 *
 * An event is never edited: it is voided — the latest one, while nothing was charged after it —,
 * its entry reversed and the asset put back as it was. Every event keeps the asset as it stood
 * before it, for the record.
 */
export class FixedAssetEvents1789860000000 implements MigrationInterface {
  name = 'FixedAssetEvents1789860000000';

  public async up(q: QueryRunner): Promise<void> {
    const setting = `NULLIF(current_setting('app.current_organization', true), '')`;
    const appRole = async (statement: string) => {
      await q.query(`
        DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN ${statement}; END IF;
        END $$`);
    };

    // ── The asset carries its impairment, apart from its depreciation ──────────────────────────
    await q.query(`ALTER TABLE "fixed_asset" ADD COLUMN "accumulated_impairment" numeric(18,2) NOT NULL DEFAULT 0`);
    await q.query(`ALTER TABLE "fixed_asset" ADD COLUMN "impairment_account_id" uuid`);
    await q.query(`
      ALTER TABLE "fixed_asset" ADD CONSTRAINT "FK_fixed_asset_impairment_account"
        FOREIGN KEY ("impairment_account_id") REFERENCES "accounts"("id") ON DELETE NO ACTION`);
    await q.query(`
      ALTER TABLE "fixed_asset" ADD CONSTRAINT "CHK_fixed_asset_impairment"
        CHECK ("accumulated_impairment" >= 0 AND "accumulated_depreciation" + "accumulated_impairment" <= "cost" - "residual_value")`);
    await q.query(`ALTER TABLE "fixed_asset_categories" ADD COLUMN "impairment_account_id" uuid`);
    await q.query(`
      ALTER TABLE "fixed_asset_categories" ADD CONSTRAINT "FK_fixed_asset_categories_impairment_account"
        FOREIGN KEY ("impairment_account_id") REFERENCES "accounts"("id") ON DELETE NO ACTION`);

    // ── The events ──────────────────────────────────────────────────────────────────────────────
    await q.query(`
      CREATE TABLE "fixed_asset_events" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL,
        "fixed_asset_id" uuid NOT NULL,
        "type" character varying(30) NOT NULL,
        "date" date NOT NULL,
        "amount" numeric(18,2) NOT NULL,
        "recoverable_amount" numeric(18,2),
        "life_extension_months" integer NOT NULL DEFAULT 0,
        "tax_basis_increase" numeric(18,2) NOT NULL DEFAULT 0,
        "account_id" uuid NOT NULL,
        "capitalization_method" character varying(20),
        "vendor_bill_id" uuid,
        "source_entry_id" uuid,
        "counter_account_id" uuid,
        "journal_entry_id" uuid,
        "cost_before" numeric(18,2) NOT NULL,
        "accumulated_before" numeric(18,2) NOT NULL,
        "impairment_before" numeric(18,2) NOT NULL,
        "residual_before" numeric(18,2) NOT NULL,
        "residual_after" numeric(18,2) NOT NULL,
        "life_before" integer NOT NULL,
        "carrying_after" numeric(18,2) NOT NULL,
        "reason" text NOT NULL,
        "created_by_user_id" uuid,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "voided_at" TIMESTAMP WITH TIME ZONE,
        "voided_by_user_id" uuid,
        "void_reason" text,
        "void_journal_entry_id" uuid,
        CONSTRAINT "PK_fixed_asset_events" PRIMARY KEY ("id"),
        CONSTRAINT "FK_fixed_asset_events_organization" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_fixed_asset_events_asset" FOREIGN KEY ("fixed_asset_id") REFERENCES "fixed_asset"("id") ON DELETE NO ACTION,
        CONSTRAINT "FK_fixed_asset_events_account" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE NO ACTION,
        CONSTRAINT "FK_fixed_asset_events_vendor_bill" FOREIGN KEY ("vendor_bill_id") REFERENCES "vendor_bills"("id") ON DELETE NO ACTION,
        CONSTRAINT "FK_fixed_asset_events_source_entry" FOREIGN KEY ("source_entry_id") REFERENCES "journal_entries"("id") ON DELETE NO ACTION,
        CONSTRAINT "FK_fixed_asset_events_counter_account" FOREIGN KEY ("counter_account_id") REFERENCES "accounts"("id") ON DELETE NO ACTION,
        CONSTRAINT "FK_fixed_asset_events_entry" FOREIGN KEY ("journal_entry_id") REFERENCES "journal_entries"("id") ON DELETE NO ACTION,
        CONSTRAINT "FK_fixed_asset_events_void_entry" FOREIGN KEY ("void_journal_entry_id") REFERENCES "journal_entries"("id") ON DELETE NO ACTION,
        CONSTRAINT "CHK_fixed_asset_events_type" CHECK ("type" IN ('ADDITION', 'IMPAIRMENT', 'IMPAIRMENT_REVERSAL')),
        CONSTRAINT "CHK_fixed_asset_events_amounts" CHECK (
          "amount" > 0 AND ("recoverable_amount" IS NULL OR "recoverable_amount" >= 0)
          AND "life_extension_months" >= 0 AND "tax_basis_increase" >= 0 AND length(btrim("reason")) > 0),
        CONSTRAINT "CHK_fixed_asset_events_shape" CHECK (
          ("type" = 'ADDITION') = ("capitalization_method" IS NOT NULL)
          AND ("capitalization_method" IS NULL OR "capitalization_method" IN ('VENDOR_BILL', 'JOURNAL_ENTRY', 'POSTED'))
          AND ((COALESCE("capitalization_method", '') = 'VENDOR_BILL') = ("vendor_bill_id" IS NOT NULL))
          AND ((COALESCE("capitalization_method", '') = 'JOURNAL_ENTRY') = ("source_entry_id" IS NOT NULL))
          AND (("type" <> 'ADDITION' OR "capitalization_method" = 'POSTED') = ("journal_entry_id" IS NOT NULL))
          AND (("type" <> 'ADDITION' OR "capitalization_method" = 'POSTED') = ("counter_account_id" IS NOT NULL))
          AND (("type" = 'ADDITION') = ("recoverable_amount" IS NULL))
          AND ("type" = 'ADDITION' OR ("life_extension_months" = 0 AND "tax_basis_increase" = 0))),
        CONSTRAINT "CHK_fixed_asset_events_void" CHECK (
          ("voided_at" IS NULL) = ("void_reason" IS NULL)
          AND ("voided_at" IS NOT NULL OR ("voided_by_user_id" IS NULL AND "void_journal_entry_id" IS NULL)))
      )`);
    await q.query(`CREATE INDEX "IDX_fixed_asset_events_asset" ON "fixed_asset_events" ("organization_id", "fixed_asset_id", "date")`);
    await q.query(`CREATE INDEX "IDX_fixed_asset_events_source_entry" ON "fixed_asset_events" ("source_entry_id") WHERE "source_entry_id" IS NOT NULL`);
    await q.query(`CREATE INDEX "IDX_fixed_asset_events_vendor_bill" ON "fixed_asset_events" ("vendor_bill_id") WHERE "vendor_bill_id" IS NOT NULL`);
    await q.query(`CREATE INDEX "IDX_fixed_asset_events_entry" ON "fixed_asset_events" ("journal_entry_id") WHERE "journal_entry_id" IS NOT NULL`);

    await q.query(`ALTER TABLE "fixed_asset_events" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "fixed_asset_events" FORCE ROW LEVEL SECURITY`);
    await q.query(`DROP POLICY IF EXISTS tenant_isolation ON "fixed_asset_events"`);
    await q.query(`
      CREATE POLICY tenant_isolation ON "fixed_asset_events"
        USING ("organization_id" = ${setting}::uuid)
        WITH CHECK ("organization_id" = ${setting}::uuid)`);
    // A record: added and read; voided, never edited nor deleted.
    await appRole(`GRANT SELECT, INSERT ON TABLE "fixed_asset_events" TO virtex_app`);
    await appRole(`REVOKE UPDATE, DELETE ON TABLE "fixed_asset_events" FROM virtex_app`);
    await appRole(`GRANT UPDATE ("voided_at", "voided_by_user_id", "void_reason", "void_journal_entry_id") ON TABLE "fixed_asset_events" TO virtex_app`);

    // Every reference above joins rows of one company to rows of the same company.
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    const dropGuard = async (table: string, constraint: string) =>
      q.query(`
        DO $$ BEGIN
          EXECUTE format('DROP TRIGGER IF EXISTS %I ON "${table}"', 'tg_same_tenant_' || substr(md5('${constraint}'), 1, 24));
        END $$`);
    for (const constraint of [
      'FK_fixed_asset_events_asset',
      'FK_fixed_asset_events_account',
      'FK_fixed_asset_events_vendor_bill',
      'FK_fixed_asset_events_source_entry',
      'FK_fixed_asset_events_counter_account',
      'FK_fixed_asset_events_entry',
      'FK_fixed_asset_events_void_entry',
    ]) {
      await dropGuard('fixed_asset_events', constraint);
    }
    await dropGuard('fixed_asset', 'FK_fixed_asset_impairment_account');
    await dropGuard('fixed_asset_categories', 'FK_fixed_asset_categories_impairment_account');
    await q.query(`DROP TABLE IF EXISTS "fixed_asset_events"`);
    await q.query(`ALTER TABLE "fixed_asset_categories" DROP CONSTRAINT IF EXISTS "FK_fixed_asset_categories_impairment_account"`);
    await q.query(`ALTER TABLE "fixed_asset_categories" DROP COLUMN IF EXISTS "impairment_account_id"`);
    await q.query(`ALTER TABLE "fixed_asset" DROP CONSTRAINT IF EXISTS "CHK_fixed_asset_impairment"`);
    await q.query(`ALTER TABLE "fixed_asset" DROP CONSTRAINT IF EXISTS "FK_fixed_asset_impairment_account"`);
    await q.query(`ALTER TABLE "fixed_asset" DROP COLUMN IF EXISTS "impairment_account_id"`);
    // What an impairment wrote down goes back into the asset: the earlier register knew no other way.
    await q.query(`UPDATE "fixed_asset" SET "book_value" = "cost" - "accumulated_depreciation" WHERE "accumulated_impairment" > 0`);
    await q.query(`ALTER TABLE "fixed_asset" DROP COLUMN IF EXISTS "accumulated_impairment"`);
  }
}
