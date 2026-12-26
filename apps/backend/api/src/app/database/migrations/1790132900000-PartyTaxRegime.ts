import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The tax regime of its own a customer or a supplier is under, by a code of the market's
 * (`MarketWithholding.partyTaxRegimes`): the Dominican RST, whose ITBIS is withheld in full by
 * whoever buys from it (Decreto 265-19, art. 9, párrafo II).
 *
 * Null is the ordinary regime, and what every existing record is: the authority grants the other, so
 * nothing on a record establishes it and there is nothing to backfill.
 */
export class PartyTaxRegime1790132900000 implements MigrationInterface {
  name = 'PartyTaxRegime1790132900000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "customers" ADD COLUMN "tax_regime" character varying(24)`);
    await q.query(`ALTER TABLE "suppliers" ADD COLUMN "tax_regime" character varying(24)`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "suppliers" DROP COLUMN "tax_regime"`);
    await q.query(`ALTER TABLE "customers" DROP COLUMN "tax_regime"`);
  }
}
