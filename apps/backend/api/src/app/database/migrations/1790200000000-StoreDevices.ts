import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * What the till needs to read a scale's label (doc 15, V6 — Retail, Pharma, Food).
 *
 *  - `products.scale_plu`: the item's code in the shop's scales (its PLU), digits only, kept
 *    without leading zeros (a scale prints PLU 123 as `00123` or `0123` depending on its layout;
 *    they are one item). Unique among the company's products when given: one label, one product.
 *  - `pos_scale_label_formats`: how the company's scales lay out the EAN-13 they print, one row per
 *    prefix (20–29) — a shop often prints weights under one prefix and prices under another. The
 *    CHECKs are the same rules as `scaleLabelLayoutProblem` in the shared contract: a layout no
 *    scale could print is refused by the database as well as by the API.
 *
 *  - `pos_drawer_openings`: each time a supervisor opens a till's drawer with no sale, why and who.
 *    A drawer otherwise opens only with what leaves a document (a cash sale or refund, the shift's
 *    opening and closing); an opening with none is the classic way cash leaves a drawer unseen, so
 *    it is recorded and printed on the shift's report. Append-only for the application role.
 *
 * Nothing existing changes: no product has a PLU and no company has a format until someone sets
 * one, and until then a code that begins with 2 is looked up as an ordinary barcode. Idempotent.
 */
export class StoreDevices1790200000000 implements MigrationInterface {
  name = 'StoreDevices1790200000000';

  public async up(q: QueryRunner): Promise<void> {
    const TENANT = `(NULLIF(current_setting('app.current_organization', true), ''))::uuid`;

    await q.query(`ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "scale_plu" character varying(6)`);
    await q.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CHK_products_scale_plu') THEN
          ALTER TABLE "products" ADD CONSTRAINT "CHK_products_scale_plu"
            CHECK ("scale_plu" IS NULL OR "scale_plu" ~ '^(0|[1-9][0-9]{0,5})$');
        END IF;
      END
      $$;
    `);
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_products_organization_scale_plu"
        ON "products" ("organization_id", "scale_plu") WHERE "scale_plu" IS NOT NULL
    `);

    await q.query(`
      CREATE TABLE IF NOT EXISTS "pos_scale_label_formats" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "organization_id" uuid NOT NULL,
        "prefix" character(2) NOT NULL,
        "plu_digits" smallint NOT NULL,
        "value" character varying(6) NOT NULL,
        "decimals" smallint NOT NULL,
        "weight_unit" character varying(16),
        "value_check_digit" boolean NOT NULL DEFAULT false,
        "updated_by" uuid,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_pos_scale_label_formats" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_pos_scale_label_formats_prefix" CHECK ("prefix" ~ '^2[0-9]$'),
        CONSTRAINT "CHK_pos_scale_label_formats_plu_digits" CHECK ("plu_digits" BETWEEN 4 AND 6),
        CONSTRAINT "CHK_pos_scale_label_formats_value" CHECK ("value" IN ('WEIGHT', 'PRICE')),
        CONSTRAINT "CHK_pos_scale_label_formats_decimals" CHECK (
          "decimals" BETWEEN 0 AND 3
          AND "decimals" <= 10 - "plu_digits" - CASE WHEN "value_check_digit" THEN 1 ELSE 0 END),
        CONSTRAINT "CHK_pos_scale_label_formats_weight_unit" CHECK (
          ("value" = 'WEIGHT' AND "weight_unit" IN ('G', 'KG', 'LB', 'OZ', 'QQ', 'TON'))
          OR ("value" = 'PRICE' AND "weight_unit" IS NULL)),
        CONSTRAINT "CHK_pos_scale_label_formats_check_digit" CHECK (
          NOT "value_check_digit" OR 10 - "plu_digits" - 1 IN (4, 5)),
        CONSTRAINT "FK_pos_scale_label_formats_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_pos_scale_label_formats_prefix"
        ON "pos_scale_label_formats" ("organization_id", "prefix")
    `);
    await q.query(`ALTER TABLE "pos_scale_label_formats" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "pos_scale_label_formats" FORCE ROW LEVEL SECURITY`);
    await q.query(`DROP POLICY IF EXISTS tenant_isolation ON "pos_scale_label_formats"`);
    await q.query(`
      CREATE POLICY tenant_isolation ON "pos_scale_label_formats"
        USING ("organization_id" = ${TENANT}) WITH CHECK ("organization_id" = ${TENANT})
    `);
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "pos_scale_label_formats" TO virtex_app;
        END IF;
      END
      $$;
    `);

    await q.query(`
      CREATE TABLE IF NOT EXISTS "pos_drawer_openings" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "organization_id" uuid NOT NULL,
        "shift_id" uuid NOT NULL,
        "terminal_id" character varying(40) NOT NULL,
        "opened_by" uuid NOT NULL,
        "reason" character varying(200) NOT NULL,
        "opened_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_pos_drawer_openings" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_pos_drawer_openings_reason" CHECK (length(btrim("reason")) >= 3),
        CONSTRAINT "FK_pos_drawer_openings_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_pos_drawer_openings_shift" FOREIGN KEY ("shift_id")
          REFERENCES "pos_shifts"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS "IDX_pos_drawer_openings_org_shift" ON "pos_drawer_openings" ("organization_id", "shift_id")
    `);
    await q.query(`ALTER TABLE "pos_drawer_openings" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "pos_drawer_openings" FORCE ROW LEVEL SECURITY`);
    await q.query(`DROP POLICY IF EXISTS tenant_isolation ON "pos_drawer_openings"`);
    await q.query(`
      CREATE POLICY tenant_isolation ON "pos_drawer_openings"
        USING ("organization_id" = ${TENANT}) WITH CHECK ("organization_id" = ${TENANT})
    `);
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT, INSERT ON "pos_drawer_openings" TO virtex_app;
          REVOKE UPDATE, DELETE ON "pos_drawer_openings" FROM virtex_app;
        END IF;
      END
      $$;
    `);
    // The owner corrects the rows of every company, here and in later migrations, without being a superuser.
    await q.query(`SELECT virtex_let_owner_maintain()`);

    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "pos_drawer_openings"`);
    await q.query(`DROP TABLE IF EXISTS "pos_scale_label_formats"`);
    await q.query(`DROP INDEX IF EXISTS "UQ_products_organization_scale_plu"`);
    await q.query(`ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "CHK_products_scale_plu"`);
    await q.query(`ALTER TABLE "products" DROP COLUMN IF EXISTS "scale_plu"`);
  }
}
