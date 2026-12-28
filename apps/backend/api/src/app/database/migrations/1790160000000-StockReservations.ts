import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Goods set aside for documents that will take them later (audit 2026-11-07, INV-07).
 *
 * Nothing set stock aside: an accepted quote — the company's sales order — promised goods the till
 * could sell a minute later, and the till offered the company's total rather than what its own
 * warehouse held.
 *
 * - `stock_reservations`: one row per (document, product, warehouse) with what was set aside and
 *   how it ended — consumed by the document's goods leaving, released, passed on to the document it
 *   became (an accepted quote's to its invoice, which opens its own row), or still open — which
 *   always add up (CHECK). At most one open row per (document, product, warehouse) (partial unique
 *   index). Only what the warehouse has free is set aside: what it lacks is reported, never
 *   reserved, so a warehouse never promises more than it holds.
 * - `stock_levels.quantity_reserved`: the sum of the open quantity of the warehouse's rows,
 *   written by the stock ledger in the same locked step. What a warehouse can still promise or sell
 *   is `quantity_on_hand − quantity_reserved`.
 *
 * Existing rows start with nothing reserved: no document reserved anything before this.
 */
export class StockReservations1790160000000 implements MigrationInterface {
  name = 'StockReservations1790160000000';

  public async up(q: QueryRunner): Promise<void> {
    const TENANT = `(NULLIF(current_setting('app.current_organization', true), ''))::uuid`;

    await q.query(`ALTER TABLE "stock_levels" ADD COLUMN IF NOT EXISTS "quantity_reserved" numeric(18,6) NOT NULL DEFAULT 0`);
    await q.query(`ALTER TABLE "stock_levels" DROP CONSTRAINT IF EXISTS "CHK_stock_levels_quantity_reserved"`);
    await q.query(`ALTER TABLE "stock_levels" ADD CONSTRAINT "CHK_stock_levels_quantity_reserved" CHECK ("quantity_reserved" >= 0)`);

    await q.query(`
      CREATE TABLE IF NOT EXISTS "stock_reservations" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL,
        "product_id" uuid NOT NULL,
        "warehouse_id" uuid NOT NULL,
        "source_type" varchar(40) NOT NULL,
        "source_id" uuid NOT NULL,
        "reference" varchar(255) NOT NULL,
        "quantity" numeric(18,6) NOT NULL,
        "quantity_open" numeric(18,6) NOT NULL,
        "quantity_consumed" numeric(18,6) NOT NULL DEFAULT 0,
        "quantity_released" numeric(18,6) NOT NULL DEFAULT 0,
        "quantity_transferred" numeric(18,6) NOT NULL DEFAULT 0,
        "status" varchar(12) NOT NULL DEFAULT 'OPEN',
        "close_reason" varchar(40) NULL,
        "closed_at" timestamptz NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_stock_reservations" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_stock_reservations_quantity" CHECK ("quantity" > 0),
        CONSTRAINT "CHK_stock_reservations_parts" CHECK (
          "quantity_open" >= 0 AND "quantity_consumed" >= 0 AND "quantity_released" >= 0 AND "quantity_transferred" >= 0
          AND "quantity_open" + "quantity_consumed" + "quantity_released" + "quantity_transferred" = "quantity"
        ),
        CONSTRAINT "CHK_stock_reservations_status" CHECK (("status" = 'OPEN') = ("quantity_open" > 0)),
        CONSTRAINT "CHK_stock_reservations_status_values" CHECK ("status" IN ('OPEN', 'FULFILLED', 'RELEASED', 'TRANSFERRED')),
        CONSTRAINT "FK_stock_reservations_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_stock_reservations_product" FOREIGN KEY ("product_id")
          REFERENCES "products"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_stock_reservations_warehouse" FOREIGN KEY ("warehouse_id")
          REFERENCES "warehouses"("id") ON DELETE NO ACTION
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_stock_reservations_level" ON "stock_reservations" ("organization_id", "product_id", "warehouse_id")`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_stock_reservations_source" ON "stock_reservations" ("organization_id", "source_type", "source_id")`,
    );
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_stock_reservations_open"
        ON "stock_reservations" ("organization_id", "source_type", "source_id", "product_id", "warehouse_id")
        WHERE "status" = 'OPEN'
    `);

    await q.query(`ALTER TABLE "stock_reservations" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "stock_reservations" FORCE ROW LEVEL SECURITY`);
    await q.query(`DROP POLICY IF EXISTS tenant_isolation ON "stock_reservations"`);
    await q.query(`
      CREATE POLICY tenant_isolation ON "stock_reservations"
        USING ("organization_id" = ${TENANT}) WITH CHECK ("organization_id" = ${TENANT})
    `);
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "stock_reservations" TO virtex_app;
        END IF;
      END
      $$;
    `);
    // The owner corrects the rows of every company, here and in later migrations, without being a superuser.
    await q.query(`SELECT virtex_let_owner_maintain()`);
    // The same-tenant guard on the new foreign keys (migration SameTenantReferences).
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "stock_reservations"`);
    await q.query(`ALTER TABLE "stock_levels" DROP CONSTRAINT IF EXISTS "CHK_stock_levels_quantity_reserved"`);
    await q.query(`ALTER TABLE "stock_levels" DROP COLUMN IF EXISTS "quantity_reserved"`);
  }
}
