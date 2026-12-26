import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A category for the income tax of the year (audit 2026-12-18, R-12).
 *
 * An expense account could be operating, non-operating or cost of sales. The tax on the result is
 * none of them: IAS 1.82(d) and IAS 12.77 put it on a line of its own, after the result before tax,
 * and an income-tax return starts from the figure above that line. Filed under «other expenses» it
 * lowered the result the return starts from.
 *
 * Only the value: PostgreSQL does not let the transaction that adds an enum value use it, and
 * migrations run one transaction each (`migrationsTransactionMode: 'each'`). The next one adds the
 * account to the companies that already exist.
 */
export class IncomeTaxExpenseCategory1790133600000 implements MigrationInterface {
  name = 'IncomeTaxExpenseCategory1790133600000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TYPE "public"."accounts_category_enum" ADD VALUE IF NOT EXISTS 'INCOME_TAX_EXPENSE'`);
  }

  public async down(): Promise<void> {
    // PostgreSQL cannot remove a value from an enum type. An unused value changes nothing.
  }
}
