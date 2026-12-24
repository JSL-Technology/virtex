import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The published facts each company keeps a copy of —its taxes, its banks— arrive by themselves
 * (ADR-0035).
 *
 *  - `published_data_rollouts`: how far a version has reached. The platform's.
 *  - `published_data_deliveries`: what each company was given, under its tenant policy. It is what
 *    lets a new delivery tell a bank the company deleted from one it never had, and a name it
 *    changed from one that is merely old.
 *  - `taxes.statutory_code` and `banks.reference_code`: which national rate, or which institution of
 *    the official list, a company's row mirrors. A row it created itself has none.
 *
 * The rows companies already have are recognised here for the taxes, by country and rate in force
 * on the row's own dates: the oldest of each period, so a second row of 18 % the company added stays
 * its own. The banks are recognised by the first delivery, which compares names, BIC and RNC.
 *
 * `platform:payroll:statutory_manage` opened three routes that wrote the payroll figures without a
 * second person. They are gone, and so is the permission.
 */
export class PublishedDataDeliveries1790250000000 implements MigrationInterface {
  name = 'PublishedDataDeliveries1790250000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "published_data_rollouts" (
        "dataset" varchar(64) NOT NULL,
        "revision" integer NOT NULL,
        "started_at" timestamptz NOT NULL,
        "finished_at" timestamptz,
        "attempts" integer NOT NULL DEFAULT 0,
        "companies" integer NOT NULL DEFAULT 0,
        "changed" integer NOT NULL DEFAULT 0,
        "failed" integer NOT NULL DEFAULT 0,
        "next_attempt_at" timestamptz,
        CONSTRAINT "PK_published_data_rollouts" PRIMARY KEY ("dataset", "revision")
      )
    `);
    await q.query(`
      CREATE TABLE "published_data_deliveries" (
        "organization_id" uuid NOT NULL,
        "dataset" varchar(64) NOT NULL,
        "revision" integer NOT NULL,
        "given" jsonb NOT NULL,
        "delivered_at" timestamptz NOT NULL,
        CONSTRAINT "PK_published_data_deliveries" PRIMARY KEY ("organization_id", "dataset"),
        CONSTRAINT "FK_published_data_deliveries_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE
      )
    `);
    await q.query(`ALTER TABLE "published_data_deliveries" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "published_data_deliveries" FORCE ROW LEVEL SECURITY`);
    await q.query(`
      CREATE POLICY tenant_isolation ON "published_data_deliveries"
        USING ("organization_id" = NULLIF(current_setting('app.current_organization', true), '')::uuid)
        WITH CHECK ("organization_id" = NULLIF(current_setting('app.current_organization', true), '')::uuid)
    `);
    await q.query(`CREATE POLICY schema_owner ON "published_data_deliveries" TO CURRENT_USER USING (true) WITH CHECK (true)`);

    await q.query(`ALTER TABLE "taxes" ADD COLUMN "statutory_code" varchar(40)`);
    await q.query(`
      WITH recognised AS (
        SELECT t."id", s."tax_code",
               row_number() OVER (PARTITION BY t."organization_id", s."tax_code", s."effective_from" ORDER BY t."created_at", t."id") AS "place"
          FROM "taxes" t
          JOIN "organizations" o ON o."id" = t."organization_id"
          JOIN "statutory_tax_rates" s ON s."country_code" = upper(btrim(o."country")) AND s."rate" = t."rate"
         WHERE t."type" = 'Porcentaje'
           AND (t."effective_from" IS NULL OR t."effective_from" = s."effective_from")
           AND (t."effective_to" IS NULL OR t."effective_to" = s."effective_to"))
      UPDATE "taxes" t SET "statutory_code" = r."tax_code" FROM recognised r WHERE r."id" = t."id" AND r."place" = 1
    `);
    await q.query(`CREATE UNIQUE INDEX "UQ_taxes_statutory_period" ON "taxes" ("organization_id", "statutory_code", "effective_from") WHERE "statutory_code" IS NOT NULL`);

    await q.query(`ALTER TABLE "banks" ADD COLUMN "reference_code" varchar(40)`);
    await q.query(`CREATE UNIQUE INDEX "UQ_banks_org_reference" ON "banks" ("organization_id", "reference_code") WHERE "reference_code" IS NOT NULL`);

    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT, INSERT, UPDATE ON "published_data_rollouts" TO virtex_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON "published_data_deliveries" TO virtex_app;
        END IF;
      END
      $$
    `);
    await q.query(`
      UPDATE "roles" SET "permissions" = array_to_string(array_remove(string_to_array("permissions", ','), 'platform:payroll:statutory_manage'), ',')
       WHERE 'platform:payroll:statutory_manage' = ANY (string_to_array("permissions", ','))
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      UPDATE "roles" SET "permissions" = "permissions" || ',platform:payroll:statutory_manage'
       WHERE "organization_id" IS NULL AND "name" = 'Platform Operations'
    `);
    await q.query(`DROP INDEX "UQ_banks_org_reference"`);
    await q.query(`ALTER TABLE "banks" DROP COLUMN "reference_code"`);
    await q.query(`DROP INDEX "UQ_taxes_statutory_period"`);
    await q.query(`ALTER TABLE "taxes" DROP COLUMN "statutory_code"`);
    await q.query(`DROP TABLE "published_data_deliveries"`);
    await q.query(`DROP TABLE "published_data_rollouts"`);
  }
}
