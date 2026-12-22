import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * What the server keeps of a sale whose electronic document its till signed (R-05).
 *
 *  - `pos_sales.offline_lease_id`: the authorisation it was signed under (`pos_signing_leases`): which
 *    device, with which certificate, stating what of the company. RESTRICT: the lease is part of the
 *    evidence of a document the customer holds.
 *  - `pos_sales.offline_attempt_key`: the key of the request the till sent before it found itself
 *    without connection. If that request did reach the server, both sales exist and only this one
 *    has a customer: a person has to credit the other, and this is how it is found. If it arrives
 *    later, it is refused.
 */
export class PosOfflineDocuments1790133400000 implements MigrationInterface {
  name = 'PosOfflineDocuments1790133400000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "pos_sales"
        ADD COLUMN "offline_lease_id" uuid NULL,
        ADD COLUMN "offline_attempt_key" varchar(255) NULL,
        ADD CONSTRAINT "FK_pos_sales_offline_lease" FOREIGN KEY ("offline_lease_id")
          REFERENCES "pos_signing_leases"("id") ON DELETE RESTRICT
    `);
    await q.query(`CREATE INDEX "IDX_pos_sales_offline_lease" ON "pos_sales" ("offline_lease_id") WHERE "offline_lease_id" IS NOT NULL`);
    await q.query(
      `CREATE INDEX "IDX_pos_sales_offline_attempt" ON "pos_sales" ("organization_id", "offline_attempt_key") WHERE "offline_attempt_key" IS NOT NULL`,
    );
    // The same-tenant guard on the new foreign key (migration SameTenantReferences).
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX "IDX_pos_sales_offline_attempt"`);
    await q.query(`DROP INDEX "IDX_pos_sales_offline_lease"`);
    await q.query(`
      ALTER TABLE "pos_sales"
        DROP CONSTRAINT "FK_pos_sales_offline_lease",
        DROP COLUMN "offline_attempt_key",
        DROP COLUMN "offline_lease_id"
    `);
  }
}
