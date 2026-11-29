import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The revaluation model (IAS 16.31-42; audit 2026-11-07, FINB-16).
 *
 * A company may carry a class of assets at fair value instead of cost (IAS 16.29) — the whole class
 * (16.36): the policy lives on the category. An asset of such a class is revalued by an event of the
 * register, alone or with the rest of its class: its accumulated depreciation and impairment are
 * eliminated against its gross amount (16.35(b)) and its cost becomes the fair value. An increase
 * goes to the asset's revaluation surplus in equity, except for what reverses a decrease the result
 * took before (16.39); a decrease goes against that surplus first and the rest to the result
 * (16.40). An impairment of a revalued asset, and its reversal, are allocated the same way (IAS
 * 36.60-61, 36.119-120). What is left is depreciated over the life that remains, and the surplus may
 * pass to retained earnings as the asset is used — each month's share in that month's depreciation
 * entry — or when it leaves, in the disposal's; never through the result (16.41).
 *
 * - `fixed_asset_categories`: `measurement_model`, `revaluation_surplus_account_id`, `surplus_transfer`.
 * - `fixed_asset`: `revaluation_surplus`; `revaluation_deficit` — the decreases the result took that
 *   an increase reverses first, less what the depreciation since has given back —;
 *   `disposal_surplus_transfer`, what its disposal moved to retained earnings; `revalued_on`, the
 *   date its carrying amount is measured from.
 * - `fixed_asset_events`: `REVALUATION`, with the fair value, the change to the cost, what the surplus
 *   and the result took, what was eliminated, the valuer, and the asset as it stood before. Every
 *   event now says what the surplus and the result took (`surplus_change`, `result_change`) and the
 *   life it left the asset with (`life_after`).
 * - `fixed_asset_depreciations`: `surplus_transfer`, what each month moved to retained earnings, and
 *   `deficit_released`, what its charge gave back of the decreases the result took.
 */
export class FixedAssetRevaluation1789870000000 implements MigrationInterface {
  name = 'FixedAssetRevaluation1789870000000';

  public async up(q: QueryRunner): Promise<void> {
    // ── The policy, on the class ─────────────────────────────────────────────────────────────────
    await q.query(`ALTER TABLE "fixed_asset_categories" ADD COLUMN "measurement_model" character varying(20) NOT NULL DEFAULT 'COST'`);
    await q.query(`ALTER TABLE "fixed_asset_categories" ADD COLUMN "revaluation_surplus_account_id" uuid`);
    await q.query(`ALTER TABLE "fixed_asset_categories" ADD COLUMN "surplus_transfer" character varying(20) NOT NULL DEFAULT 'ON_DISPOSAL'`);
    await q.query(`
      ALTER TABLE "fixed_asset_categories" ADD CONSTRAINT "FK_fixed_asset_categories_surplus_account"
        FOREIGN KEY ("revaluation_surplus_account_id") REFERENCES "accounts"("id") ON DELETE NO ACTION`);
    await q.query(`
      ALTER TABLE "fixed_asset_categories" ADD CONSTRAINT "CHK_fixed_asset_categories_measurement"
        CHECK ("measurement_model" IN ('COST', 'REVALUATION') AND "surplus_transfer" IN ('NONE', 'ON_USE', 'ON_DISPOSAL') AND ("measurement_model" = 'COST' OR "revaluation_surplus_account_id" IS NOT NULL))`);

    // ── The asset's balances ─────────────────────────────────────────────────────────────────────
    await q.query(`ALTER TABLE "fixed_asset" ADD COLUMN "revaluation_surplus" numeric(18,2) NOT NULL DEFAULT 0`);
    await q.query(`ALTER TABLE "fixed_asset" ADD COLUMN "revaluation_deficit" numeric(18,2) NOT NULL DEFAULT 0`);
    await q.query(`ALTER TABLE "fixed_asset" ADD COLUMN "disposal_surplus_transfer" numeric(18,2) NOT NULL DEFAULT 0`);
    await q.query(`ALTER TABLE "fixed_asset" ADD COLUMN "revalued_on" date`);
    // A surplus and a deficit never stand together: an increase clears the deficit before it adds to
    // the surplus, a decrease uses the surplus up before the result takes any of it.
    await q.query(`
      ALTER TABLE "fixed_asset" ADD CONSTRAINT "CHK_fixed_asset_revaluation"
        CHECK ("revaluation_surplus" >= 0 AND "revaluation_deficit" >= 0 AND "disposal_surplus_transfer" >= 0 AND ("revaluation_surplus" = 0 OR "revaluation_deficit" = 0) AND ("revalued_on" IS NOT NULL OR ("revaluation_surplus" = 0 AND "revaluation_deficit" = 0)))`);

    // ── The events ───────────────────────────────────────────────────────────────────────────────
    for (const column of [
      `"fair_value" numeric(18,2)`,
      `"cost_change" numeric(18,2) NOT NULL DEFAULT 0`,
      `"surplus_change" numeric(18,2) NOT NULL DEFAULT 0`,
      `"result_change" numeric(18,2) NOT NULL DEFAULT 0`,
      `"accumulated_eliminated" numeric(18,2) NOT NULL DEFAULT 0`,
      `"impairment_eliminated" numeric(18,2) NOT NULL DEFAULT 0`,
      `"surplus_before" numeric(18,2) NOT NULL DEFAULT 0`,
      `"deficit_before" numeric(18,2) NOT NULL DEFAULT 0`,
      `"surplus_account_id" uuid`,
      `"life_after" integer`,
      `"revalued_on_before" date`,
      `"valuer" character varying(200)`,
      `"valuer_independent" boolean`,
    ]) {
      await q.query(`ALTER TABLE "fixed_asset_events" ADD COLUMN ${column}`);
    }
    // What the events before this one took: an impairment's loss was the result's, a reversal's
    // write-back too; an addition's life is what it extended it to.
    await q.query(`
      UPDATE "fixed_asset_events"
         SET "result_change" = CASE "type" WHEN 'IMPAIRMENT' THEN -"amount" WHEN 'IMPAIRMENT_REVERSAL' THEN "amount" ELSE 0 END,
             "life_after" = "life_before" + "life_extension_months"`);
    await q.query(`ALTER TABLE "fixed_asset_events" ALTER COLUMN "life_after" SET NOT NULL`);
    await q.query(`
      ALTER TABLE "fixed_asset_events" ADD CONSTRAINT "FK_fixed_asset_events_surplus_account"
        FOREIGN KEY ("surplus_account_id") REFERENCES "accounts"("id") ON DELETE NO ACTION`);
    await q.query(`ALTER TABLE "fixed_asset_events" DROP CONSTRAINT "CHK_fixed_asset_events_type"`);
    await q.query(`ALTER TABLE "fixed_asset_events" ADD CONSTRAINT "CHK_fixed_asset_events_type" CHECK (${EVENT_TYPES})`);
    await q.query(`ALTER TABLE "fixed_asset_events" DROP CONSTRAINT "CHK_fixed_asset_events_amounts"`);
    await q.query(`ALTER TABLE "fixed_asset_events" ADD CONSTRAINT "CHK_fixed_asset_events_amounts" CHECK (${EVENT_AMOUNTS})`);
    await q.query(`ALTER TABLE "fixed_asset_events" DROP CONSTRAINT "CHK_fixed_asset_events_shape"`);
    await q.query(`ALTER TABLE "fixed_asset_events" ADD CONSTRAINT "CHK_fixed_asset_events_shape" CHECK (${EVENT_SHAPE})`);
    await q.query(`ALTER TABLE "fixed_asset_events" ADD CONSTRAINT "CHK_fixed_asset_events_allocation" CHECK (${EVENT_ALLOCATION})`);
    await q.query(`CREATE INDEX "IDX_fixed_asset_events_revaluations" ON "fixed_asset_events" ("organization_id", "fixed_asset_id", "date") WHERE "type" = 'REVALUATION' AND "voided_at" IS NULL`);

    // ── What each month moved ────────────────────────────────────────────────────────────────────
    await q.query(`ALTER TABLE "fixed_asset_depreciations" ADD COLUMN "surplus_transfer" numeric(18,2) NOT NULL DEFAULT 0`);
    await q.query(`ALTER TABLE "fixed_asset_depreciations" ADD COLUMN "deficit_released" numeric(18,2) NOT NULL DEFAULT 0`);
    await q.query(`
      ALTER TABLE "fixed_asset_depreciations" ADD CONSTRAINT "CHK_fixed_asset_depreciations_revaluation"
        CHECK ("surplus_transfer" >= 0 AND "deficit_released" >= 0)`);

    // The new accounts belong to the company of the rows that name them.
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    const dropGuard = async (table: string, constraint: string) =>
      q.query(`
        DO $$ BEGIN
          EXECUTE format('DROP TRIGGER IF EXISTS %I ON "${table}"', 'tg_same_tenant_' || substr(md5('${constraint}'), 1, 24));
        END $$`);
    await dropGuard('fixed_asset_events', 'FK_fixed_asset_events_surplus_account');
    await dropGuard('fixed_asset_categories', 'FK_fixed_asset_categories_surplus_account');

    await q.query(`ALTER TABLE "fixed_asset_depreciations" DROP CONSTRAINT IF EXISTS "CHK_fixed_asset_depreciations_revaluation"`);
    await q.query(`ALTER TABLE "fixed_asset_depreciations" DROP COLUMN IF EXISTS "deficit_released"`);
    await q.query(`ALTER TABLE "fixed_asset_depreciations" DROP COLUMN IF EXISTS "surplus_transfer"`);

    // The earlier register knew no revaluation: its events go — the assets keep the figures they
    // were left at — and an impairment's allocation to a surplus is not representable there.
    await q.query(`DROP INDEX IF EXISTS "IDX_fixed_asset_events_revaluations"`);
    await q.query(`DELETE FROM "fixed_asset_events" WHERE "type" = 'REVALUATION'`);
    // An impairment, or its reversal, the surplus took all of has no result's account to balance it.
    await q.query(`DELETE FROM "fixed_asset_events" WHERE "type" IN ('IMPAIRMENT', 'IMPAIRMENT_REVERSAL') AND "counter_account_id" IS NULL`);
    await q.query(`ALTER TABLE "fixed_asset_events" DROP CONSTRAINT IF EXISTS "CHK_fixed_asset_events_allocation"`);
    await q.query(`ALTER TABLE "fixed_asset_events" DROP CONSTRAINT "CHK_fixed_asset_events_shape"`);
    await q.query(`
      ALTER TABLE "fixed_asset_events" ADD CONSTRAINT "CHK_fixed_asset_events_shape" CHECK (
        ("type" = 'ADDITION') = ("capitalization_method" IS NOT NULL)
        AND ("capitalization_method" IS NULL OR "capitalization_method" IN ('VENDOR_BILL', 'JOURNAL_ENTRY', 'POSTED'))
        AND ((COALESCE("capitalization_method", '') = 'VENDOR_BILL') = ("vendor_bill_id" IS NOT NULL))
        AND ((COALESCE("capitalization_method", '') = 'JOURNAL_ENTRY') = ("source_entry_id" IS NOT NULL))
        AND (("type" <> 'ADDITION' OR "capitalization_method" = 'POSTED') = ("journal_entry_id" IS NOT NULL))
        AND (("type" <> 'ADDITION' OR "capitalization_method" = 'POSTED') = ("counter_account_id" IS NOT NULL))
        AND (("type" = 'ADDITION') = ("recoverable_amount" IS NULL))
        AND ("type" = 'ADDITION' OR ("life_extension_months" = 0 AND "tax_basis_increase" = 0)))`);
    await q.query(`ALTER TABLE "fixed_asset_events" DROP CONSTRAINT "CHK_fixed_asset_events_amounts"`);
    await q.query(`
      ALTER TABLE "fixed_asset_events" ADD CONSTRAINT "CHK_fixed_asset_events_amounts" CHECK (
        "amount" > 0 AND ("recoverable_amount" IS NULL OR "recoverable_amount" >= 0)
        AND "life_extension_months" >= 0 AND "tax_basis_increase" >= 0 AND length(btrim("reason")) > 0)`);
    await q.query(`ALTER TABLE "fixed_asset_events" DROP CONSTRAINT "CHK_fixed_asset_events_type"`);
    await q.query(`ALTER TABLE "fixed_asset_events" ADD CONSTRAINT "CHK_fixed_asset_events_type" CHECK ("type" IN ('ADDITION', 'IMPAIRMENT', 'IMPAIRMENT_REVERSAL'))`);
    await q.query(`ALTER TABLE "fixed_asset_events" DROP CONSTRAINT IF EXISTS "FK_fixed_asset_events_surplus_account"`);
    for (const column of [
      'valuer_independent',
      'valuer',
      'revalued_on_before',
      'life_after',
      'surplus_account_id',
      'deficit_before',
      'surplus_before',
      'impairment_eliminated',
      'accumulated_eliminated',
      'result_change',
      'surplus_change',
      'cost_change',
      'fair_value',
    ]) {
      await q.query(`ALTER TABLE "fixed_asset_events" DROP COLUMN IF EXISTS "${column}"`);
    }

    await q.query(`ALTER TABLE "fixed_asset" DROP CONSTRAINT IF EXISTS "CHK_fixed_asset_revaluation"`);
    for (const column of ['revalued_on', 'disposal_surplus_transfer', 'revaluation_deficit', 'revaluation_surplus']) {
      await q.query(`ALTER TABLE "fixed_asset" DROP COLUMN IF EXISTS "${column}"`);
    }

    await q.query(`ALTER TABLE "fixed_asset_categories" DROP CONSTRAINT IF EXISTS "CHK_fixed_asset_categories_measurement"`);
    await q.query(`ALTER TABLE "fixed_asset_categories" DROP CONSTRAINT IF EXISTS "FK_fixed_asset_categories_surplus_account"`);
    for (const column of ['surplus_transfer', 'revaluation_surplus_account_id', 'measurement_model']) {
      await q.query(`ALTER TABLE "fixed_asset_categories" DROP COLUMN IF EXISTS "${column}"`);
    }
  }
}

// The constraints, word for word as the entity declares them (`FixedAssetEvent`). A migration stays
// self-contained: it is the schema of its day, whatever the entity says later.

const EVENT_TYPES = `"type" IN ('ADDITION', 'IMPAIRMENT', 'IMPAIRMENT_REVERSAL', 'REVALUATION')`;

const EVENT_AMOUNTS = `"amount" >= 0 AND ("amount" > 0 OR "type" = 'REVALUATION') AND ("recoverable_amount" IS NULL OR "recoverable_amount" >= 0) AND ("fair_value" IS NULL OR "fair_value" >= 0) AND "life_extension_months" >= 0 AND "tax_basis_increase" >= 0 AND "life_after" > 0 AND "surplus_before" >= 0 AND "deficit_before" >= 0 AND length(btrim("reason")) > 0`;

const EVENT_SHAPE = `("type" = 'ADDITION') = ("capitalization_method" IS NOT NULL) AND ("capitalization_method" IS NULL OR "capitalization_method" IN ('VENDOR_BILL', 'JOURNAL_ENTRY', 'POSTED')) AND ((COALESCE("capitalization_method", '') = 'VENDOR_BILL') = ("vendor_bill_id" IS NOT NULL)) AND ((COALESCE("capitalization_method", '') = 'JOURNAL_ENTRY') = ("source_entry_id" IS NOT NULL)) AND (CASE "type" WHEN 'ADDITION' THEN ("capitalization_method" = 'POSTED') = ("journal_entry_id" IS NOT NULL) WHEN 'REVALUATION' THEN ("journal_entry_id" IS NULL) = ("cost_change" = 0 AND "accumulated_eliminated" = 0 AND "impairment_eliminated" = 0) ELSE "journal_entry_id" IS NOT NULL END) AND (CASE "type" WHEN 'ADDITION' THEN ("capitalization_method" = 'POSTED') = ("counter_account_id" IS NOT NULL) ELSE ("result_change" <> 0) = ("counter_account_id" IS NOT NULL) END) AND (("type" IN ('IMPAIRMENT', 'IMPAIRMENT_REVERSAL')) = ("recoverable_amount" IS NOT NULL)) AND (("type" = 'REVALUATION') = ("fair_value" IS NOT NULL)) AND ("type" = 'REVALUATION' OR ("cost_change" = 0 AND "accumulated_eliminated" = 0 AND "impairment_eliminated" = 0 AND "valuer" IS NULL AND "valuer_independent" IS NULL)) AND ("type" = 'ADDITION' OR ("life_extension_months" = 0 AND "tax_basis_increase" = 0)) AND ("type" <> 'ADDITION' OR "life_after" = "life_before" + "life_extension_months") AND ("type" IN ('ADDITION', 'REVALUATION') OR "life_after" = "life_before")`;

/**
 * What the surplus and the result took: an addition neither; an impairment's loss, split between
 * them; a reversal's write-back, too; a revaluation's change of value — in one direction — with the
 * cost moved to the fair value and the depreciation and impairment eliminated against it (16.35(b)).
 */
const EVENT_ALLOCATION = `("surplus_change" = 0 OR "surplus_account_id" IS NOT NULL) AND ("type" <> 'REVALUATION' OR "surplus_account_id" IS NOT NULL) AND ("type" <> 'ADDITION' OR ("surplus_change" = 0 AND "result_change" = 0 AND "surplus_account_id" IS NULL)) AND ("type" <> 'IMPAIRMENT' OR ("surplus_change" <= 0 AND "result_change" <= 0 AND "surplus_change" + "result_change" = -"amount")) AND ("type" <> 'IMPAIRMENT_REVERSAL' OR ("surplus_change" >= 0 AND "result_change" >= 0 AND "surplus_change" + "result_change" = "amount")) AND ("type" <> 'REVALUATION' OR (abs("surplus_change" + "result_change") = "amount" AND "surplus_change" * "result_change" >= 0 AND "fair_value" = "cost_before" - "accumulated_before" - "impairment_before" + "surplus_change" + "result_change" AND "carrying_after" = "fair_value" AND "cost_change" = "fair_value" - "cost_before" AND "accumulated_eliminated" = "accumulated_before" AND "impairment_eliminated" = "impairment_before"))`;
