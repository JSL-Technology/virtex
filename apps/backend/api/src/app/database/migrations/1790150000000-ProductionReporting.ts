import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A production order reaches the stock and the books (audit 2026-11-07, INV-20 and INV-OP-1).
 *
 * An order could be PATCHed to `COMPLETED` with a quantity produced: no component left the
 * warehouse, the finished good never entered it, and neither the kardex nor the ledger heard of it
 * (executed in the audit: order QA-INV-OP-1 «completed» 3 units of a product whose stock stayed 0).
 * The order now moves through explicit transitions — release, report output, complete, cancel — and
 * reporting output issues the components and receives the finished good in one transaction with its
 * kardex lines and its entry.
 *
 *  - `production_orders`: when it was released, completed or cancelled, and why it was cancelled.
 *    Each closing status carries its date (CHECK), and an order on the floor its release date.
 *    Existing rows are backfilled from `updated_at`, the best record of when they last changed.
 *  - `production_order_components`: the bill of materials as it stood when the order was released,
 *    per unit of output, with what has been issued against it so far. An order on the floor is not
 *    rewritten by a later edit of the bill.
 *  - `production_reports`: each report of output, numbered within its order, with the warehouses it
 *    moved, the material value it carried into the finished good and the entry that booked it.
 *  - `bill_of_material_items.line_number`: a bill keeps its lines in the order they were typed. It
 *    had no order of its own — its lines share the insert's `created_at` and their ids are random —
 *    so the components an order was released with came out in a different order each time.
 *    Existing lines are numbered by when they were created, then by id.
 *
 * The product an order makes, the product a bill is for and each component of a bill are foreign
 * keys to `products` (INV-21: they were bare uuids, so an order could name a product that did not
 * exist or belonged to another company). A product with such rows is deactivated rather than
 * deleted (`PRODUCT_DEPENDENTS`); the keys are NO ACTION so a company's erasure, which removes both
 * sides in one statement, still goes through. Added NOT VALID and validated only where no row
 * names a missing product; where one does, a NOTICE says so and the key still holds every new and
 * updated row, so an operator can correct those rows and run `VALIDATE CONSTRAINT` afterwards.
 *
 * The backfills see every company's rows through FORCE ROW LEVEL SECURITY by the owner's own policy
 * (`SchemaOwnerMaintainsEveryRow`).
 *
 * Every id the two tables hold is a foreign key with the same-tenant guard: the order (a component
 * line goes with it; a report keeps it from being deleted), the component product, the warehouses
 * a report moved and the entry that booked it (set null if an entry is ever removed, never the
 * report). Idempotent.
 */
/** The product every manufacturing row names, a key since INV-21: [table, column, constraint]. */
const PRODUCT_KEYS: ReadonlyArray<readonly [table: string, column: string, constraint: string]> = [
  ['production_orders', 'product_id', 'FK_production_orders_product'],
  ['bill_of_materials', 'product_id', 'FK_bill_of_materials_product'],
  ['bill_of_material_items', 'component_product_id', 'FK_bill_of_material_items_component'],
];

export class ProductionReporting1790150000000 implements MigrationInterface {
  name = 'ProductionReporting1790150000000';

  public async up(q: QueryRunner): Promise<void> {
    const TENANT = `(NULLIF(current_setting('app.current_organization', true), ''))::uuid`;

    await q.query(`
      ALTER TABLE "production_orders"
        ADD COLUMN IF NOT EXISTS "released_at" timestamptz,
        ADD COLUMN IF NOT EXISTS "completed_at" timestamptz,
        ADD COLUMN IF NOT EXISTS "cancelled_at" timestamptz,
        ADD COLUMN IF NOT EXISTS "cancellation_reason" varchar(500)`);
    // ONE statement, on purpose. `bill_of_material_id` is a deferred foreign key, and PostgreSQL
    // re-checks a deferred key on any row this transaction already rewrote — so a second UPDATE of
    // the same orders queues that check until commit, and the ALTER TABLE below then fails with
    // «cannot ALTER TABLE because it has pending trigger events». Found on a database holding
    // completed orders; on an empty one both forms pass.
    await q.query(`
      UPDATE "production_orders"
         SET "released_at" = CASE WHEN "status" IN ('RELEASED', 'IN_PROGRESS', 'COMPLETED')
                                  THEN COALESCE("released_at", "updated_at") ELSE "released_at" END,
             "completed_at" = CASE WHEN "status" = 'COMPLETED'
                                   THEN COALESCE("completed_at", "updated_at") ELSE "completed_at" END,
             "cancelled_at" = CASE WHEN "status" = 'CANCELLED'
                                   THEN COALESCE("cancelled_at", "updated_at") ELSE "cancelled_at" END
       WHERE "status" IN ('RELEASED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')`);
    // The backfill above makes every existing row satisfy these three.
    for (const [name, rule] of [
      ['CHK_production_orders_released', `"status" NOT IN ('RELEASED', 'IN_PROGRESS', 'COMPLETED') OR "released_at" IS NOT NULL`],
      ['CHK_production_orders_completed', `("status" = 'COMPLETED') = ("completed_at" IS NOT NULL)`],
      ['CHK_production_orders_cancelled', `("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL)`],
    ] as const) {
      await q.query(`ALTER TABLE "production_orders" DROP CONSTRAINT IF EXISTS "${name}"`);
      await q.query(`ALTER TABLE "production_orders" ADD CONSTRAINT "${name}" CHECK (${rule})`);
    }
    // Quantities are refused for every new and updated row from now on, and validated over the
    // existing ones only when all of them comply: before MFG-02 the body was saved verbatim, so an
    // order planned for 0 may exist, and a deploy must not stop on it. Where one does, the
    // constraint stays NOT VALID and a NOTICE says so, so an operator can correct those orders and
    // run `VALIDATE CONSTRAINT` afterwards (the pattern of TenantOwnedProcurementAndStock).
    const QUANTITIES = `"quantityPlanned" > 0 AND "quantityProduced" >= 0`;
    await q.query(`ALTER TABLE "production_orders" DROP CONSTRAINT IF EXISTS "CHK_production_orders_quantities"`);
    await q.query(`ALTER TABLE "production_orders" ADD CONSTRAINT "CHK_production_orders_quantities" CHECK (${QUANTITIES}) NOT VALID`);
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM "production_orders" WHERE NOT (${QUANTITIES})) THEN
          RAISE NOTICE 'production_orders: orders with a planned quantity not above zero or a negative produced one; "CHK_production_orders_quantities" left NOT VALID until they are corrected.';
        ELSE
          ALTER TABLE "production_orders" VALIDATE CONSTRAINT "CHK_production_orders_quantities";
        END IF;
      END $$;
    `);

    await q.query(`ALTER TABLE "bill_of_material_items" ADD COLUMN IF NOT EXISTS "line_number" integer`);
    await q.query(`
      UPDATE "bill_of_material_items" AS item
         SET "line_number" = numbered.position
        FROM (
          SELECT "id", ROW_NUMBER() OVER (PARTITION BY "bill_of_material_id" ORDER BY "created_at", "id") AS position
            FROM "bill_of_material_items"
        ) AS numbered
       WHERE item."id" = numbered."id" AND item."line_number" IS NULL`);
    await q.query(`ALTER TABLE "bill_of_material_items" ALTER COLUMN "line_number" SET NOT NULL`);
    await q.query(`ALTER TABLE "bill_of_material_items" DROP CONSTRAINT IF EXISTS "CHK_bill_of_material_items_line_number"`);
    await q.query(`ALTER TABLE "bill_of_material_items" ADD CONSTRAINT "CHK_bill_of_material_items_line_number" CHECK ("line_number" > 0)`);
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_bill_of_material_items_line"
        ON "bill_of_material_items" ("bill_of_material_id", "line_number")`);

    await q.query(`
      CREATE TABLE IF NOT EXISTS "production_order_components" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "organization_id" uuid NOT NULL,
        "production_order_id" uuid NOT NULL,
        "component_product_id" uuid NOT NULL,
        "line_number" integer NOT NULL,
        "quantity_per_unit" numeric(18,6) NOT NULL,
        "quantity_issued" numeric(18,6) NOT NULL DEFAULT 0,
        "value_issued" numeric(18,2) NOT NULL DEFAULT 0,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_production_order_components" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_production_order_components_quantities"
          CHECK ("quantity_per_unit" > 0 AND "quantity_issued" >= 0 AND "value_issued" >= 0),
        CONSTRAINT "FK_production_order_components_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_production_order_components_order" FOREIGN KEY ("production_order_id")
          REFERENCES "production_orders"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_production_order_components_product" FOREIGN KEY ("component_product_id")
          REFERENCES "products"("id") ON DELETE NO ACTION
      )`);
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_production_order_components_line"
        ON "production_order_components" ("production_order_id", "line_number")`);
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_production_order_components_product"
        ON "production_order_components" ("production_order_id", "component_product_id")`);

    await q.query(`
      CREATE TABLE IF NOT EXISTS "production_reports" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "organization_id" uuid NOT NULL,
        "production_order_id" uuid NOT NULL,
        "sequence" integer NOT NULL,
        "quantity" numeric(18,6) NOT NULL,
        "warehouse_id" uuid NOT NULL,
        "components_warehouse_id" uuid NOT NULL,
        "material_value" numeric(18,2) NOT NULL,
        "unit_cost" numeric(18,6) NOT NULL,
        "journal_entry_id" uuid,
        "reported_by" uuid,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_production_reports" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_production_reports_amounts"
          CHECK ("sequence" > 0 AND "quantity" > 0 AND "material_value" >= 0 AND "unit_cost" >= 0),
        CONSTRAINT "FK_production_reports_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_production_reports_order" FOREIGN KEY ("production_order_id")
          REFERENCES "production_orders"("id") ON DELETE NO ACTION,
        CONSTRAINT "FK_production_reports_warehouse" FOREIGN KEY ("warehouse_id")
          REFERENCES "warehouses"("id") ON DELETE NO ACTION,
        CONSTRAINT "FK_production_reports_components_warehouse" FOREIGN KEY ("components_warehouse_id")
          REFERENCES "warehouses"("id") ON DELETE NO ACTION,
        CONSTRAINT "FK_production_reports_journal_entry" FOREIGN KEY ("journal_entry_id")
          REFERENCES "journal_entries"("id") ON DELETE SET NULL
      )`);
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_production_reports_sequence"
        ON "production_reports" ("production_order_id", "sequence")`);
    await q.query(`
      CREATE INDEX IF NOT EXISTS "IDX_production_reports_org_order"
        ON "production_reports" ("organization_id", "production_order_id")`);

    for (const table of ['production_order_components', 'production_reports']) {
      await q.query(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
      await q.query(`DROP POLICY IF EXISTS tenant_isolation ON "${table}"`);
      await q.query(`
        CREATE POLICY tenant_isolation ON "${table}"
          USING ("organization_id" = ${TENANT}) WITH CHECK ("organization_id" = ${TENANT})`);
      await q.query(`
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
            GRANT SELECT, INSERT, UPDATE, DELETE ON "${table}" TO virtex_app;
          END IF;
        END
        $$;`);
    }
    // The owner corrects the rows of every company, here and in later migrations, without being a superuser.
    await q.query(`SELECT virtex_let_owner_maintain()`);

    for (const [table, column, constraint] of PRODUCT_KEYS) {
      await q.query(`ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "${constraint}"`);
      await q.query(`
        ALTER TABLE "${table}"
          ADD CONSTRAINT "${constraint}"
          FOREIGN KEY ("${column}") REFERENCES "products"("id") ON DELETE NO ACTION ON UPDATE NO ACTION
          NOT VALID`);
      await q.query(`
        DO $$
        BEGIN
          IF EXISTS (
            SELECT 1 FROM "${table}" t
             WHERE NOT EXISTS (SELECT 1 FROM "products" p WHERE p."id" = t."${column}")
          ) THEN
            RAISE NOTICE '${table}: rows name products that do not exist; "${constraint}" left NOT VALID until they are corrected.';
          ELSE
            ALTER TABLE "${table}" VALIDATE CONSTRAINT "${constraint}";
          END IF;
        END $$;
      `);
    }

    // Installs the guard on every eligible foreign key that lacks it: a component line and a report
    // point at an order of the same company only, and every product key at that company's product.
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const [table, , constraint] of PRODUCT_KEYS) {
      await q.query(`
        DO $$ BEGIN
          EXECUTE format('DROP TRIGGER IF EXISTS %I ON "${table}"', 'tg_same_tenant_' || substr(md5('${constraint}'), 1, 24));
        END $$`);
      await q.query(`ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "${constraint}"`);
    }
    await q.query(`DROP TABLE IF EXISTS "production_reports"`);
    await q.query(`DROP TABLE IF EXISTS "production_order_components"`);
    await q.query(`DROP INDEX IF EXISTS "UQ_bill_of_material_items_line"`);
    await q.query(`ALTER TABLE "bill_of_material_items" DROP CONSTRAINT IF EXISTS "CHK_bill_of_material_items_line_number"`);
    await q.query(`ALTER TABLE "bill_of_material_items" DROP COLUMN IF EXISTS "line_number"`);
    for (const name of [
      'CHK_production_orders_released',
      'CHK_production_orders_completed',
      'CHK_production_orders_cancelled',
      'CHK_production_orders_quantities',
    ]) {
      await q.query(`ALTER TABLE "production_orders" DROP CONSTRAINT IF EXISTS "${name}"`);
    }
    await q.query(`
      ALTER TABLE "production_orders"
        DROP COLUMN IF EXISTS "cancellation_reason",
        DROP COLUMN IF EXISTS "cancelled_at",
        DROP COLUMN IF EXISTS "completed_at",
        DROP COLUMN IF EXISTS "released_at"`);
  }
}
