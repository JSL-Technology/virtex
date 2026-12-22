import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * An account nobody gave a start date to has none, instead of the day its row was written.
 *
 * `accounts.effective_from` defaulted to `CURRENT_DATE`. Whatever creates an account without naming
 * the date — a migration that adds an account to every chart, an import — left it closed to every
 * entry dated before that day. It mattered little while only the manual form looked at the window;
 * the ledger now enforces it on every entry (C-04), so that default would refuse a supplier invoice
 * for a date nobody chose. Absent now means what it says: no restriction.
 *
 * Nothing stored changes: the dates already in place are the ones people chose, or the start of the
 * open year (`AccountsEffectiveFromOpenYear`).
 */
export class AccountsWithoutAStartDate1790210500000 implements MigrationInterface {
  name = 'AccountsWithoutAStartDate1790210500000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "accounts" ALTER COLUMN "effective_from" DROP DEFAULT`);
    await q.query(`ALTER TABLE "accounts" ALTER COLUMN "effective_from" DROP NOT NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`UPDATE "accounts" SET "effective_from" = "created_at"::date WHERE "effective_from" IS NULL`);
    await q.query(`ALTER TABLE "accounts" ALTER COLUMN "effective_from" SET NOT NULL`);
    await q.query(`ALTER TABLE "accounts" ALTER COLUMN "effective_from" SET DEFAULT ('now'::text)::date`);
  }
}
