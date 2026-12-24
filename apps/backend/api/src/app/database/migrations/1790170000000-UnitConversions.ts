import { MigrationInterface, QueryRunner } from 'typeorm';
import { seedUnitRatios } from '../seeds/tenant-defaults';

/**
 * Units of measure that convert into each other (audit 2026-11-07, INV-14).
 *
 * Nothing converted: a product was stocked in one unit and every document moved its quantity as if
 * it were in that unit, whatever the line said. Ten boxes bought became ten pieces in stock; a bill
 * of materials that asked for 500 g of a component stocked by the kilogram was refused, or would
 * have issued 500 kg. Now:
 *
 * - `unit_of_measure.ratio` and `tenant_units_of_measure.ratio`: how many of the category's
 *   reference unit one unit is (1 LB = 0.45359237 KG). Any two units of a category with a ratio
 *   convert. NULL for a unit whose size belongs to the product — a box, a pack.
 * - `product_unit_conversions`: what one of a unit holds of the product's stock unit — «CJ = 24
 *   UND» for this product — which also lets a product convert across categories (a piece that
 *   weighs 0.5 kg). Tenant data, under row-level security.
 * - `products.purchase_unit_of_measure` / `sales_unit_of_measure`: the unit a purchase or a sale
 *   line takes unless it says otherwise. NULL means the stock unit.
 * - `stock_factor` on every document line that moves stock — invoice, quote, purchase order and
 *   vendor bill lines —: the stock units one unit of the line holds, resolved when the line is
 *   written and frozen there. A later change to a packaging does not change what a document
 *   already moved, or will move.
 *
 * Existing rows: every quantity written before this moved stock one-for-one, so every existing line
 * gets a factor of 1, which is what happened. The procurement lines that name a product — orders,
 * requisitions, requests for quotation and agreements — defaulted their unit to «UND» whatever the
 * product was stocked in; they are set to the product's stock unit, the unit their quantities were
 * in fact moved in. Invoice lines keep the unit they printed: they are fiscal records.
 */
export class UnitConversions1790170000000 implements MigrationInterface {
  name = 'UnitConversions1790170000000';

  public async up(q: QueryRunner): Promise<void> {
    const TENANT = `(NULLIF(current_setting('app.current_organization', true), ''))::uuid`;

    // ── Ratios to the category's reference unit ─────────────────────────────────────────────
    await q.query(`ALTER TABLE "unit_of_measure" ADD COLUMN IF NOT EXISTS "ratio" numeric(24,12) NULL`);
    await q.query(`ALTER TABLE "unit_of_measure" DROP CONSTRAINT IF EXISTS "CHK_unit_of_measure_ratio"`);
    await q.query(`ALTER TABLE "unit_of_measure" ADD CONSTRAINT "CHK_unit_of_measure_ratio" CHECK ("ratio" IS NULL OR "ratio" > 0)`);
    await seedUnitRatios(q);

    await q.query(`ALTER TABLE "tenant_units_of_measure" ADD COLUMN IF NOT EXISTS "ratio" numeric(24,12) NULL`);
    await q.query(`ALTER TABLE "tenant_units_of_measure" DROP CONSTRAINT IF EXISTS "CHK_tenant_units_of_measure_ratio"`);
    await q.query(
      `ALTER TABLE "tenant_units_of_measure" ADD CONSTRAINT "CHK_tenant_units_of_measure_ratio" CHECK ("ratio" IS NULL OR "ratio" > 0)`,
    );

    // ── A product's own packagings ──────────────────────────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS "product_unit_conversions" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL,
        "product_id" uuid NOT NULL,
        "unit_of_measure" varchar(16) NOT NULL,
        "factor" numeric(24,12) NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_product_unit_conversions" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_product_unit_conversions_factor" CHECK ("factor" > 0),
        CONSTRAINT "FK_product_unit_conversions_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_product_unit_conversions_product" FOREIGN KEY ("product_id")
          REFERENCES "products"("id") ON DELETE CASCADE
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_product_unit_conversions_product_unit"
        ON "product_unit_conversions" ("organization_id", "product_id", "unit_of_measure")
    `);
    await q.query(`ALTER TABLE "product_unit_conversions" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "product_unit_conversions" FORCE ROW LEVEL SECURITY`);
    await q.query(`DROP POLICY IF EXISTS tenant_isolation ON "product_unit_conversions"`);
    await q.query(`
      CREATE POLICY tenant_isolation ON "product_unit_conversions"
        USING ("organization_id" = ${TENANT}) WITH CHECK ("organization_id" = ${TENANT})
    `);
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "product_unit_conversions" TO virtex_app;
        END IF;
      END
      $$;
    `);
    // The owner corrects the rows of every company, here and in later migrations, without being a superuser.
    await q.query(`SELECT virtex_let_owner_maintain()`);

    // ── The units a product is bought and sold in by default ─────────────────────────────────
    await q.query(`ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "purchase_unit_of_measure" varchar(16) NULL`);
    await q.query(`ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "sales_unit_of_measure" varchar(16) NULL`);

    // ── The factor each document line moves stock by ─────────────────────────────────────────
    for (const table of ['invoice_line_item', 'quote_lines', 'purchase_order_lines', 'vendor_bill_line']) {
      await q.query(`ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "stock_factor" numeric(24,12) NOT NULL DEFAULT 1`);
      await q.query(`ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "CHK_${table}_stock_factor"`);
      await q.query(`ALTER TABLE "${table}" ADD CONSTRAINT "CHK_${table}_stock_factor" CHECK ("stock_factor" > 0)`);
    }
    await q.query(`ALTER TABLE "quote_lines" ADD COLUMN IF NOT EXISTS "unit_of_measure" varchar(16) NULL`);
    await q.query(`ALTER TABLE "vendor_bill_line" ADD COLUMN IF NOT EXISTS "unit_of_measure" varchar(16) NULL`);

    // Procurement lines state the unit their quantities were actually moved in (see above).
    for (const table of ['purchase_order_lines', 'purchase_requisition_lines', 'purchase_rfq_lines', 'purchase_agreement_lines']) {
      await q.query(`
        UPDATE "${table}" AS line
           SET "unit_of_measure" = product."unit_of_measure"
          FROM "products" AS product
         WHERE line."product_id" = product."id"
           AND line."unit_of_measure" IS DISTINCT FROM product."unit_of_measure"
      `);
    }

    // The same-tenant guard on the new foreign keys (migration SameTenantReferences).
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "vendor_bill_line" DROP COLUMN IF EXISTS "unit_of_measure"`);
    await q.query(`ALTER TABLE "quote_lines" DROP COLUMN IF EXISTS "unit_of_measure"`);
    for (const table of ['invoice_line_item', 'quote_lines', 'purchase_order_lines', 'vendor_bill_line']) {
      await q.query(`ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "CHK_${table}_stock_factor"`);
      await q.query(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "stock_factor"`);
    }
    await q.query(`ALTER TABLE "products" DROP COLUMN IF EXISTS "sales_unit_of_measure"`);
    await q.query(`ALTER TABLE "products" DROP COLUMN IF EXISTS "purchase_unit_of_measure"`);
    await q.query(`DROP TABLE IF EXISTS "product_unit_conversions"`);
    await q.query(`ALTER TABLE "tenant_units_of_measure" DROP CONSTRAINT IF EXISTS "CHK_tenant_units_of_measure_ratio"`);
    await q.query(`ALTER TABLE "tenant_units_of_measure" DROP COLUMN IF EXISTS "ratio"`);
    await q.query(`ALTER TABLE "unit_of_measure" DROP CONSTRAINT IF EXISTS "CHK_unit_of_measure_ratio"`);
    await q.query(`ALTER TABLE "unit_of_measure" DROP COLUMN IF EXISTS "ratio"`);
  }
}
