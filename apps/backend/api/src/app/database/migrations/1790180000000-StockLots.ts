import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Lots, serial numbers and expiry dates (doc 15 §8, V4 — Retail; audit 2026-11-07, INV-06).
 *
 * `products.trackingMethod` has said LOT or SERIAL_NUMBER since the baseline, and nothing honoured
 * it: no balance per lot, no lot on a movement, no expiry, no way to answer «who got lot A1?». Now:
 *
 * - `stock_lots`: one row per lot or serial number of a product — its code as printed on the goods,
 *   its expiry and manufacturing dates, and whether it may be sold (ACTIVE, QUARANTINE, RECALLED).
 * - `stock_lot_levels`: what each warehouse holds of each lot. The lots of a product in a warehouse
 *   add up to `stock_levels.quantity_on_hand`; `StockLedgerService.move` writes both in one step.
 * - `stock_movements.lot_id`: the lot each kardex line moved, so a lot is traced backward to the
 *   receipt and supplier and forward to every invoice and customer from the ledger alone.
 * - `stock_movements.reverses_source_type/_id`: the document a movement undoes (a credit note
 *   undoes an invoice), so a reversal returns exactly the lots that left, net of earlier reversals.
 * - `stock_lot_events`: who quarantined, released or recalled a lot, when and why. Append-only:
 *   the application role may insert and read it, never change it.
 * - `products.tracks_expiry`: whether the product's lots carry an expiry date.
 * - The documents that name lots keep what their lines asked for: invoice and vendor bill lines
 *   and transfer lines (`lots`), adjustment lines (one lot each, `lot_id` or a new `lot_code`);
 *   transfers and production reports keep what moved (`moved_lots`, `output_lots`).
 *
 * Existing data: no product could hold lots before, so none does. A product already marked LOT or
 * SERIAL_NUMBER that holds stock gets one lot «SIN-LOTE» per product holding what each warehouse
 * has, so the three balances agree from the first movement; its movements so far name no lot.
 */
export class StockLots1790180000000 implements MigrationInterface {
  name = 'StockLots1790180000000';

  public async up(q: QueryRunner): Promise<void> {
    const TENANT = `(NULLIF(current_setting('app.current_organization', true), ''))::uuid`;

    // ── Lots ──────────────────────────────────────────────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS "stock_lots" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "organization_id" uuid NOT NULL,
        "product_id" uuid NOT NULL,
        "code" character varying(80) NOT NULL,
        "expiry_date" date,
        "manufactured_on" date,
        "status" character varying(16) NOT NULL DEFAULT 'ACTIVE',
        "status_reason" character varying(500),
        "recalled_at" TIMESTAMP WITH TIME ZONE,
        "recalled_by_user_id" uuid,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_stock_lots" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_stock_lots_status" CHECK ("status" IN ('ACTIVE', 'QUARANTINE', 'RECALLED')),
        CONSTRAINT "CHK_stock_lots_code" CHECK (length(btrim("code")) > 0),
        CONSTRAINT "CHK_stock_lots_recall" CHECK (("status" = 'RECALLED') = ("recalled_at" IS NOT NULL)),
        CONSTRAINT "FK_stock_lots_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_stock_lots_product" FOREIGN KEY ("product_id")
          REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_stock_lots_product_code" ON "stock_lots" ("organization_id", "product_id", "code")
    `);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_stock_lots_expiry" ON "stock_lots" ("organization_id", "expiry_date")`);

    // ── What each warehouse holds of each lot ─────────────────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS "stock_lot_levels" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "organization_id" uuid NOT NULL,
        "lot_id" uuid NOT NULL,
        "product_id" uuid NOT NULL,
        "warehouse_id" uuid NOT NULL,
        "quantity_on_hand" numeric(18,6) NOT NULL DEFAULT '0',
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_stock_lot_levels" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_stock_lot_levels_quantity" CHECK ("quantity_on_hand" >= 0),
        CONSTRAINT "FK_stock_lot_levels_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_stock_lot_levels_lot" FOREIGN KEY ("lot_id")
          REFERENCES "stock_lots"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_stock_lot_levels_product" FOREIGN KEY ("product_id")
          REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_stock_lot_levels_warehouse" FOREIGN KEY ("warehouse_id")
          REFERENCES "warehouses"("id") ON DELETE NO ACTION ON UPDATE NO ACTION
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_stock_lot_levels_lot_warehouse" ON "stock_lot_levels" ("lot_id", "warehouse_id")
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS "IDX_stock_lot_levels_product_warehouse"
        ON "stock_lot_levels" ("organization_id", "product_id", "warehouse_id")
    `);

    // ── The history of a lot's standing: append-only ──────────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS "stock_lot_events" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "organization_id" uuid NOT NULL,
        "lot_id" uuid NOT NULL,
        "kind" character varying(24) NOT NULL,
        "status_before" character varying(16) NOT NULL,
        "status_after" character varying(16) NOT NULL,
        "reason" character varying(500) NOT NULL,
        "details" jsonb,
        "actor_user_id" uuid,
        "occurred_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_stock_lot_events" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_stock_lot_events_kind" CHECK ("kind" IN ('QUARANTINED', 'RELEASED', 'RECALLED', 'DATES_CORRECTED')),
        CONSTRAINT "FK_stock_lot_events_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_stock_lot_events_lot" FOREIGN KEY ("lot_id")
          REFERENCES "stock_lots"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS "IDX_stock_lot_events_lot" ON "stock_lot_events" ("organization_id", "lot_id", "occurred_at")
    `);

    for (const table of ['stock_lots', 'stock_lot_levels', 'stock_lot_events']) {
      await q.query(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
      await q.query(`DROP POLICY IF EXISTS tenant_isolation ON "${table}"`);
      await q.query(`
        CREATE POLICY tenant_isolation ON "${table}"
          USING ("organization_id" = ${TENANT}) WITH CHECK ("organization_id" = ${TENANT})
      `);
      await q.query(`
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
            ${
              table === 'stock_lot_events'
                ? `GRANT SELECT, INSERT ON "${table}" TO virtex_app; REVOKE UPDATE, DELETE ON "${table}" FROM virtex_app;`
                : `GRANT SELECT, INSERT, UPDATE, DELETE ON "${table}" TO virtex_app;`
            }
          END IF;
        END
        $$;
      `);
    }

    // ── The kardex names the lot, and the document a line undoes ──────────────────────────────
    await q.query(`ALTER TABLE "stock_movements" ADD COLUMN IF NOT EXISTS "lot_id" uuid`);
    await q.query(`ALTER TABLE "stock_movements" ADD COLUMN IF NOT EXISTS "reverses_source_type" character varying(40)`);
    await q.query(`ALTER TABLE "stock_movements" ADD COLUMN IF NOT EXISTS "reverses_source_id" uuid`);
    await q.query(`ALTER TABLE "stock_movements" DROP CONSTRAINT IF EXISTS "FK_stock_movements_lot"`);
    await q.query(`
      ALTER TABLE "stock_movements" ADD CONSTRAINT "FK_stock_movements_lot" FOREIGN KEY ("lot_id")
        REFERENCES "stock_lots"("id") ON DELETE NO ACTION ON UPDATE NO ACTION
    `);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_stock_movements_lot" ON "stock_movements" ("organization_id", "lot_id")`);
    await q.query(`
      CREATE INDEX IF NOT EXISTS "IDX_stock_movements_reverses"
        ON "stock_movements" ("organization_id", "reverses_source_type", "reverses_source_id")
    `);

    // ── Expiry per product ──────────────────────────────────────────────────────────────────
    await q.query(`ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "tracks_expiry" boolean NOT NULL DEFAULT false`);
    await q.query(`ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "CHK_products_tracks_expiry"`);
    await q.query(`
      ALTER TABLE "products" ADD CONSTRAINT "CHK_products_tracks_expiry"
        CHECK ("tracks_expiry" = false OR "trackingMethod" <> 'NONE')
    `);

    // ── The documents that name lots ──────────────────────────────────────────────────────────
    // What a line asks for, in its unit: kept until the document moves the goods. What moved is
    // the kardex's (`stock_movements.lot_id`), copied where the document shows it.
    await q.query(`ALTER TABLE "invoice_line_item" ADD COLUMN IF NOT EXISTS "lots" jsonb`);
    await q.query(`ALTER TABLE "vendor_bill_line" ADD COLUMN IF NOT EXISTS "lots" jsonb`);
    await q.query(`ALTER TABLE "stock_transfer_lines" ADD COLUMN IF NOT EXISTS "lots" jsonb`);
    await q.query(`ALTER TABLE "stock_transfer_lines" ADD COLUMN IF NOT EXISTS "moved_lots" jsonb`);
    await q.query(`ALTER TABLE "production_reports" ADD COLUMN IF NOT EXISTS "output_lots" jsonb`);
    await q.query(`ALTER TABLE "inventory_adjustment_lines" ADD COLUMN IF NOT EXISTS "lot_id" uuid`);
    await q.query(`ALTER TABLE "inventory_adjustment_lines" ADD COLUMN IF NOT EXISTS "lot_code" character varying(80)`);
    await q.query(`ALTER TABLE "inventory_adjustment_lines" ADD COLUMN IF NOT EXISTS "lot_expiry_date" date`);
    await q.query(`ALTER TABLE "inventory_adjustment_lines" ADD COLUMN IF NOT EXISTS "lot_manufactured_on" date`);
    await q.query(`ALTER TABLE "inventory_adjustment_lines" DROP CONSTRAINT IF EXISTS "FK_inventory_adjustment_lines_lot"`);
    await q.query(`
      ALTER TABLE "inventory_adjustment_lines" ADD CONSTRAINT "FK_inventory_adjustment_lines_lot" FOREIGN KEY ("lot_id")
        REFERENCES "stock_lots"("id") ON DELETE NO ACTION ON UPDATE NO ACTION
    `);

    // ── Products already marked as tracked that hold stock: one opening lot (see above) ──────
    // Runs as the migration owner, which bypasses row-level security, across every company.
    await q.query(`
      INSERT INTO "stock_lots" ("organization_id", "product_id", "code")
      SELECT DISTINCT p."organization_id", p."id", 'SIN-LOTE'
        FROM "products" p
        JOIN "stock_levels" l ON l."product_id" = p."id" AND l."quantity_on_hand" > 0
       WHERE p."trackingMethod" <> 'NONE'
      ON CONFLICT DO NOTHING
    `);
    await q.query(`
      INSERT INTO "stock_lot_levels" ("organization_id", "lot_id", "product_id", "warehouse_id", "quantity_on_hand")
      SELECT l."organization_id", lot."id", l."product_id", l."warehouse_id", l."quantity_on_hand"
        FROM "stock_levels" l
        JOIN "products" p ON p."id" = l."product_id" AND p."trackingMethod" <> 'NONE'
        JOIN "stock_lots" lot ON lot."product_id" = l."product_id" AND lot."code" = 'SIN-LOTE'
       WHERE l."quantity_on_hand" > 0
      ON CONFLICT DO NOTHING
    `);

    // The same-tenant guard on the new foreign keys (migration SameTenantReferences).
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
    await q.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    // The same-tenant guards fire on updates of the lot, so they go before the columns do.
    for (const [table, constraint] of [
      ['inventory_adjustment_lines', 'FK_inventory_adjustment_lines_lot'],
      ['stock_movements', 'FK_stock_movements_lot'],
    ]) {
      await q.query(`
        DO $$ BEGIN
          EXECUTE format('DROP TRIGGER IF EXISTS %I ON "${table}"', 'tg_same_tenant_' || substr(md5('${constraint}'), 1, 24));
        END $$`);
    }
    await q.query(`ALTER TABLE "inventory_adjustment_lines" DROP CONSTRAINT IF EXISTS "FK_inventory_adjustment_lines_lot"`);
    for (const column of ['lot_manufactured_on', 'lot_expiry_date', 'lot_code', 'lot_id']) {
      await q.query(`ALTER TABLE "inventory_adjustment_lines" DROP COLUMN IF EXISTS "${column}"`);
    }
    await q.query(`ALTER TABLE "production_reports" DROP COLUMN IF EXISTS "output_lots"`);
    await q.query(`ALTER TABLE "stock_transfer_lines" DROP COLUMN IF EXISTS "moved_lots"`);
    await q.query(`ALTER TABLE "stock_transfer_lines" DROP COLUMN IF EXISTS "lots"`);
    await q.query(`ALTER TABLE "vendor_bill_line" DROP COLUMN IF EXISTS "lots"`);
    await q.query(`ALTER TABLE "invoice_line_item" DROP COLUMN IF EXISTS "lots"`);
    await q.query(`ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "CHK_products_tracks_expiry"`);
    await q.query(`ALTER TABLE "products" DROP COLUMN IF EXISTS "tracks_expiry"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_stock_movements_reverses"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_stock_movements_lot"`);
    await q.query(`ALTER TABLE "stock_movements" DROP CONSTRAINT IF EXISTS "FK_stock_movements_lot"`);
    await q.query(`ALTER TABLE "stock_movements" DROP COLUMN IF EXISTS "reverses_source_id"`);
    await q.query(`ALTER TABLE "stock_movements" DROP COLUMN IF EXISTS "reverses_source_type"`);
    await q.query(`ALTER TABLE "stock_movements" DROP COLUMN IF EXISTS "lot_id"`);
    await q.query(`DROP TABLE IF EXISTS "stock_lot_events"`);
    await q.query(`DROP TABLE IF EXISTS "stock_lot_levels"`);
    await q.query(`DROP TABLE IF EXISTS "stock_lots"`);
  }
}
