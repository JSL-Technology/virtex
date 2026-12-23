import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The documents a company issued on paper during a declared contingency are found by the moment they
 * were issued (R-03): the counts of each contingency, the list of what is to be replaced and each
 * replacement read them. Till sales and returns had an index by company and moment; invoices, only by
 * their calendar date, and supplier bills none by date: both were read whole.
 */
export class ContingencyPaperDocumentsIndexes1790133200000 implements MigrationInterface {
  name = 'ContingencyPaperDocumentsIndexes1790133200000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_invoices_org_issued_at" ON "invoices" ("organization_id", "issued_at")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_vendor_bills_org_date" ON "vendor_bills" ("organization_id", "date")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "IDX_vendor_bills_org_date"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_invoices_org_issued_at"`);
  }
}
