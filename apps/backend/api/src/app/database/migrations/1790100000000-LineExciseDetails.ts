import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The excises of a line by the authority's own code (audit 2026-12-12, N-03).
 *
 * A Dominican e-CF states every additional tax by its Table I code, totals them by code, and the
 * DGII recomputes each from fields of the item (degrees of alcohol, reference quantity,
 * subquantity, retail price). The line kept one excise amount and nothing else, so an invoice with
 * ISC could not be transmitted at all. `excise_details` records, as the line was sold:
 *
 *  - `excises`: each tax by code, with the rate printed and its amount, and whether it was part of
 *    the ITBIS base (codes 006–039 are; 001–005 are not);
 *  - `attributes`: the item fields the e-CF states for the authority to recompute them.
 *
 * Null on every line whose excise is the tenant's own rate and fixed amount, as all were before.
 */
export class LineExciseDetails1790100000000 implements MigrationInterface {
  name = 'LineExciseDetails1790100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "invoice_line_item" ADD COLUMN IF NOT EXISTS "excise_details" jsonb`);
    await queryRunner.query(`
      ALTER TABLE "invoice_line_item"
        ADD CONSTRAINT "CHK_invoice_line_item_excise_details"
        CHECK ("excise_details" IS NULL OR (jsonb_typeof("excise_details") = 'object' AND jsonb_typeof("excise_details" -> 'excises') = 'array'))`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "invoice_line_item" DROP CONSTRAINT IF EXISTS "CHK_invoice_line_item_excise_details"`);
    await queryRunner.query(`ALTER TABLE "invoice_line_item" DROP COLUMN IF EXISTS "excise_details"`);
  }
}
