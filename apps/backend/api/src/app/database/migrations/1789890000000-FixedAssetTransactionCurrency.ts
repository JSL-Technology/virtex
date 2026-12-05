import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The currency an asset — or a later cost added to it — was bought in (audit 2026-11-07, FINB-16).
 *
 * An asset bought abroad, or paid from a dollar account, entered the register as a figure in the
 * books' currency and nothing else: which currency it was bought in, for how much in it and at which
 * rate was lost — and the acquisition posted here could not even be offset to a dollar bank account,
 * which takes dollar lines only (FIN-AC-03).
 *
 * A fixed asset is a non-monetary item carried at historical cost: it is recorded at the spot rate
 * of the day it was bought (IAS 21.21-22) and never restated for exchange afterwards (IAS 21.23(b)).
 * So the three figures of the transaction are kept beside the cost they gave, all three or none:
 * `transaction_currency`, `transaction_amount` in it, `transaction_rate` to the books' currency. On
 * an event only an addition carries them: it is the only one bought.
 */
export class FixedAssetTransactionCurrency1789890000000 implements MigrationInterface {
  name = 'FixedAssetTransactionCurrency1789890000000';

  public async up(q: QueryRunner): Promise<void> {
    for (const table of ['fixed_asset', 'fixed_asset_events']) {
      await q.query(
        `ALTER TABLE "${table}" ADD COLUMN "transaction_currency" character varying(3), ADD COLUMN "transaction_amount" numeric(18,2), ADD COLUMN "transaction_rate" numeric(18,6)`,
      );
    }
    await q.query(
      `ALTER TABLE "fixed_asset" ADD CONSTRAINT "FK_fixed_asset_transaction_currency" FOREIGN KEY ("transaction_currency") REFERENCES "currency"("code")`,
    );
    await q.query(
      `ALTER TABLE "fixed_asset_events" ADD CONSTRAINT "FK_fixed_asset_events_transaction_currency" FOREIGN KEY ("transaction_currency") REFERENCES "currency"("code")`,
    );
    await q.query(`ALTER TABLE "fixed_asset" ADD CONSTRAINT "CHK_fixed_asset_transaction_currency" CHECK (${CHK_FIXED_ASSET_TRANSACTION_CURRENCY})`);
    await q.query(`ALTER TABLE "fixed_asset_events" ADD CONSTRAINT "CHK_fixed_asset_events_transaction_currency" CHECK (${CHK_FIXED_ASSET_EVENT_TRANSACTION_CURRENCY})`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fixed_asset_events" DROP CONSTRAINT IF EXISTS "CHK_fixed_asset_events_transaction_currency"`);
    await q.query(`ALTER TABLE "fixed_asset" DROP CONSTRAINT IF EXISTS "CHK_fixed_asset_transaction_currency"`);
    await q.query(`ALTER TABLE "fixed_asset_events" DROP CONSTRAINT IF EXISTS "FK_fixed_asset_events_transaction_currency"`);
    await q.query(`ALTER TABLE "fixed_asset" DROP CONSTRAINT IF EXISTS "FK_fixed_asset_transaction_currency"`);
    for (const table of ['fixed_asset_events', 'fixed_asset']) {
      await q.query(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "transaction_rate", DROP COLUMN IF EXISTS "transaction_amount", DROP COLUMN IF EXISTS "transaction_currency"`);
    }
  }
}

/** All three figures of the transaction, or none: a currency code, a positive amount, a positive rate. */
const CHK_FIXED_ASSET_TRANSACTION_CURRENCY = `("transaction_currency" IS NULL AND "transaction_amount" IS NULL AND "transaction_rate" IS NULL) OR ("transaction_currency" ~ '^[A-Z]{3}$' AND "transaction_amount" > 0 AND "transaction_rate" > 0)`;

/** The same on an event, which only an addition may carry: it is the only event that is bought. */
const CHK_FIXED_ASSET_EVENT_TRANSACTION_CURRENCY = `("transaction_currency" IS NULL AND "transaction_amount" IS NULL AND "transaction_rate" IS NULL) OR ("type" = 'ADDITION' AND "transaction_currency" ~ '^[A-Z]{3}$' AND "transaction_amount" > 0 AND "transaction_rate" > 0)`;
