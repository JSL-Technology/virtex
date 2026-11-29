import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Part of an asset leaving the books, and an asset moving between branches (audit 2026-11-07,
 * FINB-16).
 *
 * The register disposed of an asset whole or not at all: ten of a hundred chairs sold, the engine
 * of a truck replaced (IAS 16.70), could only be booked by hand beside a register that kept the
 * asset whole. And an asset moved to another branch by an edit of its branch, with no record of
 * when, from where, or why.
 *
 * - `PARTIAL_DISPOSAL`: a share of the asset (`fraction`) leaves — by units of the ones it groups
 *   (`fixed_asset.quantity`), or by the cost of the part. Its cost, its depreciation, its impairment
 *   and its surplus leave in the same share (`cost_change`, `accumulated_eliminated`,
 *   `impairment_eliminated`, `surplus_change`), charged first for the days of its month it was still
 *   used (`depreciation_charged`); what it was sold for (`proceeds`, to `cash_account_id`) against its
 *   carrying amount is the gain or the loss (`result_change`, to `counter_account_id`). Its tax book
 *   loses the same share (`tax_*_removed`, `tax_depreciation_charged`).
 * - `TRANSFER`: from one branch to another, on a day (`from_branch_id`, `to_branch_id`); the ledger
 *   keeps no branch on its lines, so it posts nothing.
 */
export class FixedAssetPartialDisposalsAndTransfers1789880000000 implements MigrationInterface {
  name = 'FixedAssetPartialDisposalsAndTransfers1789880000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fixed_asset" ADD COLUMN "quantity" numeric(18,4) NOT NULL DEFAULT 1`);
    await q.query(`ALTER TABLE "fixed_asset" ADD CONSTRAINT "CHK_fixed_asset_quantity" CHECK ("quantity" > 0)`);

    for (const column of [
      `"fraction" numeric(9,8)`,
      `"quantity_before" numeric(18,4) NOT NULL DEFAULT 1`,
      `"quantity_after" numeric(18,4) NOT NULL DEFAULT 1`,
      `"proceeds" numeric(18,2)`,
      `"cash_account_id" uuid`,
      `"depreciation_charged" numeric(18,2) NOT NULL DEFAULT 0`,
      `"tax_basis_removed" numeric(18,2) NOT NULL DEFAULT 0`,
      `"tax_residual_removed" numeric(18,2) NOT NULL DEFAULT 0`,
      `"tax_accumulated_removed" numeric(18,2) NOT NULL DEFAULT 0`,
      `"tax_opening_removed" numeric(18,2) NOT NULL DEFAULT 0`,
      `"tax_depreciation_charged" numeric(18,2) NOT NULL DEFAULT 0`,
      `"from_branch_id" uuid`,
      `"to_branch_id" uuid`,
    ]) {
      await q.query(`ALTER TABLE "fixed_asset_events" ADD COLUMN ${column}`);
    }
    await q.query(`
      ALTER TABLE "fixed_asset_events" ADD CONSTRAINT "FK_fixed_asset_events_cash_account"
        FOREIGN KEY ("cash_account_id") REFERENCES "accounts"("id") ON DELETE NO ACTION`);
    await q.query(`
      ALTER TABLE "fixed_asset_events" ADD CONSTRAINT "FK_fixed_asset_events_from_branch"
        FOREIGN KEY ("from_branch_id") REFERENCES "branches"("id") ON DELETE NO ACTION`);
    await q.query(`
      ALTER TABLE "fixed_asset_events" ADD CONSTRAINT "FK_fixed_asset_events_to_branch"
        FOREIGN KEY ("to_branch_id") REFERENCES "branches"("id") ON DELETE NO ACTION`);

    for (const [name, text] of [
      ['CHK_fixed_asset_events_type', EVENT_TYPES],
      ['CHK_fixed_asset_events_amounts', EVENT_AMOUNTS],
      ['CHK_fixed_asset_events_shape', EVENT_SHAPE],
      ['CHK_fixed_asset_events_allocation', EVENT_ALLOCATION],
    ]) {
      await q.query(`ALTER TABLE "fixed_asset_events" DROP CONSTRAINT "${name}"`);
      await q.query(`ALTER TABLE "fixed_asset_events" ADD CONSTRAINT "${name}" CHECK (${text})`);
    }
    await q.query(`ALTER TABLE "fixed_asset_events" ADD CONSTRAINT "CHK_fixed_asset_events_parts" CHECK (${EVENT_PARTS})`);
    await q.query(`CREATE INDEX "IDX_fixed_asset_events_partial" ON "fixed_asset_events" ("fixed_asset_id", "date") WHERE "type" = 'PARTIAL_DISPOSAL' AND "voided_at" IS NULL`);

    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    const dropGuard = async (table: string, constraint: string) =>
      q.query(`
        DO $$ BEGIN
          EXECUTE format('DROP TRIGGER IF EXISTS %I ON "${table}"', 'tg_same_tenant_' || substr(md5('${constraint}'), 1, 24));
        END $$`);
    for (const constraint of ['FK_fixed_asset_events_cash_account', 'FK_fixed_asset_events_from_branch', 'FK_fixed_asset_events_to_branch']) {
      await dropGuard('fixed_asset_events', constraint);
    }
    // The earlier register knew neither: their events go, and the assets keep the figures they were left at.
    await q.query(`DROP INDEX IF EXISTS "IDX_fixed_asset_events_partial"`);
    await q.query(`DELETE FROM "fixed_asset_events" WHERE "type" IN ('PARTIAL_DISPOSAL', 'TRANSFER')`);
    await q.query(`ALTER TABLE "fixed_asset_events" DROP CONSTRAINT IF EXISTS "CHK_fixed_asset_events_parts"`);
    for (const [name, text] of [
      ['CHK_fixed_asset_events_type', PREVIOUS_TYPES],
      ['CHK_fixed_asset_events_amounts', PREVIOUS_AMOUNTS],
      ['CHK_fixed_asset_events_shape', PREVIOUS_SHAPE],
      ['CHK_fixed_asset_events_allocation', PREVIOUS_ALLOCATION],
    ]) {
      await q.query(`ALTER TABLE "fixed_asset_events" DROP CONSTRAINT "${name}"`);
      await q.query(`ALTER TABLE "fixed_asset_events" ADD CONSTRAINT "${name}" CHECK (${text})`);
    }
    for (const constraint of ['FK_fixed_asset_events_to_branch', 'FK_fixed_asset_events_from_branch', 'FK_fixed_asset_events_cash_account']) {
      await q.query(`ALTER TABLE "fixed_asset_events" DROP CONSTRAINT IF EXISTS "${constraint}"`);
    }
    for (const column of [
      'to_branch_id',
      'from_branch_id',
      'tax_depreciation_charged',
      'tax_opening_removed',
      'tax_accumulated_removed',
      'tax_residual_removed',
      'tax_basis_removed',
      'depreciation_charged',
      'cash_account_id',
      'proceeds',
      'quantity_after',
      'quantity_before',
      'fraction',
    ]) {
      await q.query(`ALTER TABLE "fixed_asset_events" DROP COLUMN IF EXISTS "${column}"`);
    }
    await q.query(`ALTER TABLE "fixed_asset" DROP CONSTRAINT IF EXISTS "CHK_fixed_asset_quantity"`);
    await q.query(`ALTER TABLE "fixed_asset" DROP COLUMN IF EXISTS "quantity"`);
  }
}

// The constraints, word for word as the entity declares them (`FixedAssetEvent`). A migration stays
// self-contained: it is the schema of its day, whatever the entity says later.

const EVENT_TYPES = `"type" IN ('ADDITION', 'IMPAIRMENT', 'IMPAIRMENT_REVERSAL', 'REVALUATION', 'PARTIAL_DISPOSAL', 'TRANSFER')`;

const EVENT_AMOUNTS = `"amount" >= 0 AND ("amount" > 0 OR "type" IN ('REVALUATION', 'TRANSFER')) AND ("recoverable_amount" IS NULL OR "recoverable_amount" >= 0) AND ("fair_value" IS NULL OR "fair_value" >= 0) AND "life_extension_months" >= 0 AND "tax_basis_increase" >= 0 AND "life_after" > 0 AND "surplus_before" >= 0 AND "deficit_before" >= 0 AND "quantity_before" > 0 AND "quantity_after" > 0 AND length(btrim("reason")) > 0`;

const EVENT_SHAPE = `("type" = 'ADDITION') = ("capitalization_method" IS NOT NULL) AND ("capitalization_method" IS NULL OR "capitalization_method" IN ('VENDOR_BILL', 'JOURNAL_ENTRY', 'POSTED')) AND ((COALESCE("capitalization_method", '') = 'VENDOR_BILL') = ("vendor_bill_id" IS NOT NULL)) AND ((COALESCE("capitalization_method", '') = 'JOURNAL_ENTRY') = ("source_entry_id" IS NOT NULL)) AND (CASE "type" WHEN 'ADDITION' THEN ("capitalization_method" = 'POSTED') = ("journal_entry_id" IS NOT NULL) WHEN 'REVALUATION' THEN ("journal_entry_id" IS NULL) = ("cost_change" = 0 AND "accumulated_eliminated" = 0 AND "impairment_eliminated" = 0) WHEN 'TRANSFER' THEN "journal_entry_id" IS NULL ELSE "journal_entry_id" IS NOT NULL END) AND (CASE "type" WHEN 'ADDITION' THEN ("capitalization_method" = 'POSTED') = ("counter_account_id" IS NOT NULL) ELSE ("result_change" <> 0) = ("counter_account_id" IS NOT NULL) END) AND (("type" IN ('IMPAIRMENT', 'IMPAIRMENT_REVERSAL')) = ("recoverable_amount" IS NOT NULL)) AND (("type" = 'REVALUATION') = ("fair_value" IS NOT NULL)) AND ("type" IN ('REVALUATION', 'PARTIAL_DISPOSAL') OR ("cost_change" = 0 AND "accumulated_eliminated" = 0 AND "impairment_eliminated" = 0)) AND ("type" = 'REVALUATION' OR ("valuer" IS NULL AND "valuer_independent" IS NULL)) AND ("type" = 'ADDITION' OR ("life_extension_months" = 0 AND "tax_basis_increase" = 0)) AND ("type" <> 'ADDITION' OR "life_after" = "life_before" + "life_extension_months") AND ("type" IN ('ADDITION', 'REVALUATION') OR "life_after" = "life_before")`;

/**
 * What the surplus and the result took: an addition and a transfer neither; an impairment's loss,
 * split between them; a reversal's write-back, too; a revaluation's change of value — in one
 * direction — with the cost moved to the fair value and the depreciation and impairment eliminated
 * against it (16.35(b)); a part leaving, its share of the surplus to retained earnings and its gain
 * or loss — what it was sold for less what it carried.
 */
const EVENT_ALLOCATION = `("surplus_change" = 0 OR "surplus_account_id" IS NOT NULL) AND ("type" <> 'REVALUATION' OR "surplus_account_id" IS NOT NULL) AND ("type" NOT IN ('ADDITION', 'TRANSFER') OR ("surplus_change" = 0 AND "result_change" = 0 AND "surplus_account_id" IS NULL)) AND ("type" <> 'IMPAIRMENT' OR ("surplus_change" <= 0 AND "result_change" <= 0 AND "surplus_change" + "result_change" = -"amount")) AND ("type" <> 'IMPAIRMENT_REVERSAL' OR ("surplus_change" >= 0 AND "result_change" >= 0 AND "surplus_change" + "result_change" = "amount")) AND ("type" <> 'REVALUATION' OR (abs("surplus_change" + "result_change") = "amount" AND "surplus_change" * "result_change" >= 0 AND "fair_value" = "cost_before" - "accumulated_before" - "impairment_before" + "surplus_change" + "result_change" AND "carrying_after" = "fair_value" AND "cost_change" = "fair_value" - "cost_before" AND "accumulated_eliminated" = "accumulated_before" AND "impairment_eliminated" = "impairment_before")) AND ("type" <> 'PARTIAL_DISPOSAL' OR ("cost_change" = -"amount" AND "accumulated_eliminated" >= "depreciation_charged" AND "impairment_eliminated" >= 0 AND "surplus_change" <= 0 AND "result_change" = "proceeds" - ("amount" - "accumulated_eliminated" - "impairment_eliminated")))`;

/** A part leaving says how much of the asset, for what, and what its books lost; a transfer, between which branches. */
const EVENT_PARTS = `(("type" = 'PARTIAL_DISPOSAL') = ("fraction" IS NOT NULL)) AND ("fraction" IS NULL OR ("fraction" > 0 AND "fraction" < 1)) AND (("type" = 'PARTIAL_DISPOSAL') = ("proceeds" IS NOT NULL)) AND ("proceeds" IS NULL OR "proceeds" >= 0) AND (("cash_account_id" IS NOT NULL) = (COALESCE("proceeds", 0) > 0)) AND ("type" = 'PARTIAL_DISPOSAL' OR ("quantity_after" = "quantity_before" AND "depreciation_charged" = 0 AND "tax_basis_removed" = 0 AND "tax_residual_removed" = 0 AND "tax_accumulated_removed" = 0 AND "tax_opening_removed" = 0 AND "tax_depreciation_charged" = 0)) AND ("quantity_after" <= "quantity_before") AND ("depreciation_charged" >= 0 AND "tax_basis_removed" >= 0 AND "tax_residual_removed" >= 0 AND "tax_accumulated_removed" >= "tax_opening_removed" AND "tax_opening_removed" >= 0 AND "tax_depreciation_charged" >= 0) AND ("type" = 'TRANSFER' OR ("from_branch_id" IS NULL AND "to_branch_id" IS NULL)) AND ("type" <> 'TRANSFER' OR "from_branch_id" IS DISTINCT FROM "to_branch_id")`;

// As migration 1789870000000 left them, for `down`.

const PREVIOUS_TYPES = `"type" IN ('ADDITION', 'IMPAIRMENT', 'IMPAIRMENT_REVERSAL', 'REVALUATION')`;

const PREVIOUS_AMOUNTS = `"amount" >= 0 AND ("amount" > 0 OR "type" = 'REVALUATION') AND ("recoverable_amount" IS NULL OR "recoverable_amount" >= 0) AND ("fair_value" IS NULL OR "fair_value" >= 0) AND "life_extension_months" >= 0 AND "tax_basis_increase" >= 0 AND "life_after" > 0 AND "surplus_before" >= 0 AND "deficit_before" >= 0 AND length(btrim("reason")) > 0`;

const PREVIOUS_SHAPE = `("type" = 'ADDITION') = ("capitalization_method" IS NOT NULL) AND ("capitalization_method" IS NULL OR "capitalization_method" IN ('VENDOR_BILL', 'JOURNAL_ENTRY', 'POSTED')) AND ((COALESCE("capitalization_method", '') = 'VENDOR_BILL') = ("vendor_bill_id" IS NOT NULL)) AND ((COALESCE("capitalization_method", '') = 'JOURNAL_ENTRY') = ("source_entry_id" IS NOT NULL)) AND (CASE "type" WHEN 'ADDITION' THEN ("capitalization_method" = 'POSTED') = ("journal_entry_id" IS NOT NULL) WHEN 'REVALUATION' THEN ("journal_entry_id" IS NULL) = ("cost_change" = 0 AND "accumulated_eliminated" = 0 AND "impairment_eliminated" = 0) ELSE "journal_entry_id" IS NOT NULL END) AND (CASE "type" WHEN 'ADDITION' THEN ("capitalization_method" = 'POSTED') = ("counter_account_id" IS NOT NULL) ELSE ("result_change" <> 0) = ("counter_account_id" IS NOT NULL) END) AND (("type" IN ('IMPAIRMENT', 'IMPAIRMENT_REVERSAL')) = ("recoverable_amount" IS NOT NULL)) AND (("type" = 'REVALUATION') = ("fair_value" IS NOT NULL)) AND ("type" = 'REVALUATION' OR ("cost_change" = 0 AND "accumulated_eliminated" = 0 AND "impairment_eliminated" = 0 AND "valuer" IS NULL AND "valuer_independent" IS NULL)) AND ("type" = 'ADDITION' OR ("life_extension_months" = 0 AND "tax_basis_increase" = 0)) AND ("type" <> 'ADDITION' OR "life_after" = "life_before" + "life_extension_months") AND ("type" IN ('ADDITION', 'REVALUATION') OR "life_after" = "life_before")`;

const PREVIOUS_ALLOCATION = `("surplus_change" = 0 OR "surplus_account_id" IS NOT NULL) AND ("type" <> 'REVALUATION' OR "surplus_account_id" IS NOT NULL) AND ("type" <> 'ADDITION' OR ("surplus_change" = 0 AND "result_change" = 0 AND "surplus_account_id" IS NULL)) AND ("type" <> 'IMPAIRMENT' OR ("surplus_change" <= 0 AND "result_change" <= 0 AND "surplus_change" + "result_change" = -"amount")) AND ("type" <> 'IMPAIRMENT_REVERSAL' OR ("surplus_change" >= 0 AND "result_change" >= 0 AND "surplus_change" + "result_change" = "amount")) AND ("type" <> 'REVALUATION' OR (abs("surplus_change" + "result_change") = "amount" AND "surplus_change" * "result_change" >= 0 AND "fair_value" = "cost_before" - "accumulated_before" - "impairment_before" + "surplus_change" + "result_change" AND "carrying_after" = "fair_value" AND "cost_change" = "fair_value" - "cost_before" AND "accumulated_eliminated" = "accumulated_before" AND "impairment_eliminated" = "impairment_before"))`;
