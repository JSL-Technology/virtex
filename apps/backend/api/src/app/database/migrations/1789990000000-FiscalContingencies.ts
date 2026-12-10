import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Declared contingencies, and the electronic documents that replace what was issued during them
 * (Decreto 587-24, arts. 40.2, 41 and 42; DGII, «Instructivo de Contingencia de Facturación
 * Electrónica», octubre 2026; Informe Técnico e-CF, §19).
 *
 * When an electronic issuer cannot issue e-CF at all, it declares the contingency in the Oficina
 * Virtual — for the whole company (TOTAL) or for some of its branches (PARTIAL) — and issues
 * pre-printed serie B meanwhile, for fifteen calendar days at most. Only the serie B issued inside a
 * contingency so declared supports the buyer's costs, expenses and ITBIS credit (art. 42). Once it
 * ends, each of them is replaced within thirty days by an e-CF of the equivalent type that cites it
 * with `CodigoModificacion` 4 and is sent to the DGII only, never to the buyer (art. 41).
 *
 * `fiscal_contingencies` is the company's record of what it declared. `fiscal_submissions` gains
 * what a replacement carries: the paper number it replaces, the date it was issued on, the
 * contingency, and the expiry of the e-NCF range it was drawn from (`FechaVencimientoSecuencia`).
 */
export class FiscalContingencies1789990000000 implements MigrationInterface {
  name = 'FiscalContingencies1789990000000';

  public async up(q: QueryRunner): Promise<void> {
    const TENANT = `(NULLIF(current_setting('app.current_organization', true), ''))::uuid`;
    await q.query(`
      CREATE TABLE "fiscal_contingencies" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL,
        "country_code" varchar(2) NOT NULL,
        "scope" varchar(8) NOT NULL,
        "branch_ids" uuid[] NOT NULL DEFAULT '{}',
        "reason" text NOT NULL,
        "authority_reference" varchar(64) NULL,
        "started_at" timestamptz NOT NULL,
        "ended_at" timestamptz NULL,
        "end_note" text NULL,
        "declared_by" uuid NULL,
        "ended_by" uuid NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_fiscal_contingencies" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_fiscal_contingencies_scope" CHECK ("scope" IN ('TOTAL', 'PARTIAL')),
        CONSTRAINT "CHK_fiscal_contingencies_branches" CHECK (
          ("scope" = 'TOTAL' AND cardinality("branch_ids") = 0) OR ("scope" = 'PARTIAL' AND cardinality("branch_ids") > 0)
        ),
        CONSTRAINT "CHK_fiscal_contingencies_period" CHECK ("ended_at" IS NULL OR "ended_at" >= "started_at"),
        CONSTRAINT "CHK_fiscal_contingencies_reason" CHECK (length(btrim("reason")) > 0),
        CONSTRAINT "FK_fiscal_contingencies_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE
      )
    `);
    // One contingency open at a time: a second declaration while one is open would let the fifteen
    // days of art. 40.2 be extended by declaring again.
    await q.query(
      `CREATE UNIQUE INDEX "UQ_fiscal_contingencies_open" ON "fiscal_contingencies" ("organization_id") WHERE "ended_at" IS NULL`,
    );
    await q.query(`CREATE INDEX "IDX_fiscal_contingencies_org_started" ON "fiscal_contingencies" ("organization_id", "started_at")`);
    await q.query(`ALTER TABLE "fiscal_contingencies" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "fiscal_contingencies" FORCE ROW LEVEL SECURITY`);
    await q.query(`DROP POLICY IF EXISTS tenant_isolation ON "fiscal_contingencies"`);
    await q.query(`
      CREATE POLICY tenant_isolation ON "fiscal_contingencies"
        USING ("organization_id" = ${TENANT}) WITH CHECK ("organization_id" = ${TENANT})
    `);
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "fiscal_contingencies" TO virtex_app;
        END IF;
      END
      $$;
    `);

    await q.query(`
      ALTER TABLE "fiscal_submissions"
        ADD COLUMN "replaces_fiscal_number" varchar(64) NULL,
        ADD COLUMN "replaces_issued_on" date NULL,
        ADD COLUMN "contingency_id" uuid NULL,
        ADD COLUMN "sequence_expires_on" date NULL,
        ADD CONSTRAINT "CHK_fiscal_submissions_replacement" CHECK (
          ("replaces_fiscal_number" IS NULL AND "replaces_issued_on" IS NULL AND "contingency_id" IS NULL)
          OR ("replaces_fiscal_number" IS NOT NULL AND "replaces_issued_on" IS NOT NULL AND "contingency_id" IS NOT NULL)
        ),
        ADD CONSTRAINT "FK_fiscal_submissions_contingency" FOREIGN KEY ("contingency_id")
          REFERENCES "fiscal_contingencies"("id") ON DELETE RESTRICT
    `);
    // A paper document is replaced once.
    await q.query(
      `CREATE UNIQUE INDEX "UQ_fiscal_submissions_replaces" ON "fiscal_submissions" ("organization_id", "replaces_fiscal_number")
        WHERE "replaces_fiscal_number" IS NOT NULL`,
    );
    await q.query(
      `CREATE INDEX "IDX_fiscal_submissions_contingency_id" ON "fiscal_submissions" ("contingency_id") WHERE "contingency_id" IS NOT NULL`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "IDX_fiscal_submissions_contingency_id"`);
    await q.query(`DROP INDEX IF EXISTS "UQ_fiscal_submissions_replaces"`);
    await q.query(`
      ALTER TABLE "fiscal_submissions"
        DROP CONSTRAINT IF EXISTS "FK_fiscal_submissions_contingency",
        DROP CONSTRAINT IF EXISTS "CHK_fiscal_submissions_replacement",
        DROP COLUMN IF EXISTS "sequence_expires_on",
        DROP COLUMN IF EXISTS "contingency_id",
        DROP COLUMN IF EXISTS "replaces_issued_on",
        DROP COLUMN IF EXISTS "replaces_fiscal_number"
    `);
    await q.query(`DROP TABLE IF EXISTS "fiscal_contingencies"`);
  }
}
