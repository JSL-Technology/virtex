import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A receipt says how it was paid in the words every other document uses (audit 2026-12-27, FU-34).
 *
 * It had a list of its own: `CHEQUE` where the invoice and the company's payment methods say `CHECK`,
 * and `CARD` where they say which. The DGII's 623 looked for the common words, so a withholding of
 * the State collected by cheque was refused. It also records now which of the company's own methods
 * it was, as the invoice does.
 *
 * Of a card the old list did not say which: it is `CREDIT_CARD`, as a till's card is.
 *
 * The version before this one still writes the old words, during a rollout and after a way back. The
 * column takes text and a trigger translates them before the check sees them; the next version drops
 * the trigger and its function (tools/db/awaiting-removal.json).
 */
const KINDS = `'CASH', 'BANK_TRANSFER', 'CHECK', 'CREDIT_CARD', 'DEBIT_CARD', 'OTHER'`;

export class ReceiptsInTheCommonPaymentWords1790280000000 implements MigrationInterface {
  name = 'ReceiptsInTheCommonPaymentWords1790280000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "customer_payments" ALTER COLUMN "payment_method" DROP DEFAULT`);
    await q.query(`
      ALTER TABLE "customer_payments" ALTER COLUMN "payment_method" TYPE varchar(20)
        USING CASE "payment_method"::text WHEN 'CHEQUE' THEN 'CHECK' WHEN 'CARD' THEN 'CREDIT_CARD' ELSE "payment_method"::text END`);
    await q.query(`ALTER TABLE "customer_payments" ALTER COLUMN "payment_method" SET DEFAULT 'BANK_TRANSFER'`);
    await q.query(`ALTER TABLE "customer_payments" ADD COLUMN "payment_method_code" varchar(20)`);
    await q.query(`ALTER TABLE "customer_payments" ADD CONSTRAINT "CHK_customer_payments_payment_method" CHECK ("payment_method" IN (${KINDS}))`);
    await q.query(`DROP TYPE "customer_payments_payment_method_enum"`);

    await q.query(`
      CREATE FUNCTION virtex_receipt_in_common_payment_words() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
      BEGIN
        NEW."payment_method" := CASE NEW."payment_method" WHEN 'CHEQUE' THEN 'CHECK' WHEN 'CARD' THEN 'CREDIT_CARD' ELSE NEW."payment_method" END;
        RETURN NEW;
      END $$`);
    await q.query(`
      CREATE TRIGGER "tg_customer_payments_common_payment_words" BEFORE INSERT OR UPDATE OF "payment_method" ON "customer_payments"
        FOR EACH ROW EXECUTE FUNCTION virtex_receipt_in_common_payment_words()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TRIGGER "tg_customer_payments_common_payment_words" ON "customer_payments"`);
    await q.query(`DROP FUNCTION virtex_receipt_in_common_payment_words()`);
    await q.query(`ALTER TABLE "customer_payments" DROP CONSTRAINT "CHK_customer_payments_payment_method"`);
    await q.query(`ALTER TABLE "customer_payments" DROP COLUMN "payment_method_code"`);
    await q.query(`CREATE TYPE "customer_payments_payment_method_enum" AS ENUM ('CASH', 'BANK_TRANSFER', 'CHEQUE', 'CARD', 'OTHER')`);
    await q.query(`ALTER TABLE "customer_payments" ALTER COLUMN "payment_method" DROP DEFAULT`);
    await q.query(`
      ALTER TABLE "customer_payments" ALTER COLUMN "payment_method" TYPE "customer_payments_payment_method_enum"
        USING (CASE "payment_method" WHEN 'CHECK' THEN 'CHEQUE' WHEN 'CREDIT_CARD' THEN 'CARD' WHEN 'DEBIT_CARD' THEN 'CARD' ELSE "payment_method" END)::"customer_payments_payment_method_enum"`);
    await q.query(`ALTER TABLE "customer_payments" ALTER COLUMN "payment_method" SET DEFAULT 'BANK_TRANSFER'`);
  }
}
