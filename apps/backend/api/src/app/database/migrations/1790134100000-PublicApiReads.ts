import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * What the public API reads by (audit 2026-12-18, R-16): one index per list it pages, newest first,
 * and the reference the other system gave an invoice, so that a program that lost the answer can ask
 * whether its order was already billed.
 */
export class PublicApiReads1790134100000 implements MigrationInterface {
  name = 'PublicApiReads1790134100000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "invoices" ADD COLUMN "external_reference" varchar(64) NULL`);
    await q.query(
      `CREATE INDEX "IDX_invoices_org_external_reference" ON "invoices" ("organization_id", "external_reference") WHERE "external_reference" IS NOT NULL`,
    );
    for (const table of ['customers', 'products', 'invoices']) {
      await q.query(`CREATE INDEX "IDX_${table}_org_created" ON "${table}" ("organization_id", "created_at", "id")`);
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const table of ['customers', 'products', 'invoices']) await q.query(`DROP INDEX "IDX_${table}_org_created"`);
    await q.query(`DROP INDEX "IDX_invoices_org_external_reference"`);
    await q.query(`ALTER TABLE "invoices" DROP COLUMN "external_reference"`);
  }
}
