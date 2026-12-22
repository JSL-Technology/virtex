import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Whom a landed cost is owed to.
 *
 * Its type credits an account of the company's choosing. When that is the payables control account
 * the debt was nobody's: the freight was in the ledger and in no supplier's statement (audit
 * 2026-12-21, C-08). The ledger now asks for the supplier, and the document has to say which one.
 *
 * Null for what was applied before, and for a cost credited to an account that is not a supplier's.
 */
export class LandedCostSupplier1790210600000 implements MigrationInterface {
  name = 'LandedCostSupplier1790210600000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "landed_cost_allocations" ADD COLUMN "supplier_id" uuid`);
    await q.query(
      `ALTER TABLE "landed_cost_allocations" ADD CONSTRAINT "FK_landed_cost_allocations_supplier"
         FOREIGN KEY ("supplier_id") REFERENCES "suppliers" ("id") ON DELETE RESTRICT`,
    );
    await q.query(
      `CREATE INDEX "IDX_landed_cost_allocations_supplier" ON "landed_cost_allocations" ("supplier_id") WHERE "supplier_id" IS NOT NULL`,
    );
    // A supplier of another company is refused by the database too.
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    // The guard fires on updates of the column, so it goes before the column does.
    await q.query(`
      DO $$ BEGIN
        EXECUTE format('DROP TRIGGER IF EXISTS %I ON "landed_cost_allocations"', 'tg_same_tenant_' || substr(md5('FK_landed_cost_allocations_supplier'), 1, 24));
      END $$`);
    await q.query(`ALTER TABLE "landed_cost_allocations" DROP COLUMN "supplier_id"`);
  }
}
