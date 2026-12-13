import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A month's return records why the authority did not ask for it (audit 2026-12-13, F-08): the
 * Dominican 607 and 608 of a company whose comprobantes were all electronic. Decided by the market
 * from the month's own comprobantes at each generation; null — owed — for every row there is.
 */
export class FiscalReportFilingDispensation1790130600000 implements MigrationInterface {
  name = 'FiscalReportFilingDispensation1790130600000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fiscal_report_filings" ADD COLUMN "dispensation" jsonb NULL`);
    await q.query(
      `ALTER TABLE "fiscal_report_filings" ADD CONSTRAINT "CHK_fiscal_report_filings_dispensation"
         CHECK ("dispensation" IS NULL OR jsonb_typeof("dispensation") = 'object')`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fiscal_report_filings" DROP CONSTRAINT IF EXISTS "CHK_fiscal_report_filings_dispensation"`);
    await q.query(`ALTER TABLE "fiscal_report_filings" DROP COLUMN IF EXISTS "dispensation"`);
  }
}
