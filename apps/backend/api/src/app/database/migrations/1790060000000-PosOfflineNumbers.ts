import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The till's offline mode: comprobantes reserved for a terminal before it loses the server, and the
 * sales it rang while it could not reach it.
 *
 * A till that cannot reach the server cannot sign an e-CF: the certificate lives on the server, and
 * a document without the issuer's signature is no e-CF. What the DGII's «Instructivo de Contingencia
 * de Facturación Electrónica» (02-instructivos, 15-oct-2026) gives an issuer that cannot issue
 * electronically is the pre-printed series («comprobantes fiscales no electrónicos autorizados»),
 * under a contingency declared in the Oficina Virtual for at most fifteen days, each replaced by an
 * e-CF sent to the DGII within thirty days of its end (Decreto 587-24, arts. 40.2 and 41). A
 * company that does not issue electronically hands the same series as it always does.
 *
 * `pos_offline_numbers` holds the numbers drawn from the company's range for one terminal while it
 * was online, one row each, so a number is spent exactly once: by the sale that used it, which
 * points back. `pos_sales.offline_synced_at` says a sale was rung offline and when the server
 * received it; its `createdAt` is when it was rung, which is the date the 607 reports.
 */
export class PosOfflineNumbers1790060000000 implements MigrationInterface {
  name = 'PosOfflineNumbers1790060000000';

  public async up(q: QueryRunner): Promise<void> {
    const TENANT = `(NULLIF(current_setting('app.current_organization', true), ''))::uuid`;
    await q.query(`
      CREATE TABLE "pos_offline_numbers" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL,
        "terminal_id" varchar(120) NOT NULL,
        "branch_id" uuid NULL,
        "fiscal_number" varchar(19) NOT NULL,
        "fiscal_document_type" varchar(8) NOT NULL,
        "fiscal_sequence" bigint NULL,
        "fiscal_series" varchar(16) NULL,
        "expires_on" date NULL,
        "reserved_by" uuid NULL,
        "reserved_at" timestamptz NOT NULL DEFAULT now(),
        "pos_sale_id" uuid NULL,
        "used_at" timestamptz NULL,
        CONSTRAINT "PK_pos_offline_numbers" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_pos_offline_numbers_used" CHECK (("pos_sale_id" IS NULL) = ("used_at" IS NULL)),
        CONSTRAINT "FK_pos_offline_numbers_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_pos_offline_numbers_branch" FOREIGN KEY ("branch_id")
          REFERENCES "branches"("id") ON DELETE NO ACTION,
        CONSTRAINT "FK_pos_offline_numbers_sale" FOREIGN KEY ("pos_sale_id")
          REFERENCES "pos_sales"("id") ON DELETE RESTRICT
      )
    `);
    await q.query(
      `CREATE UNIQUE INDEX "UQ_pos_offline_numbers_org_number" ON "pos_offline_numbers" ("organization_id", "fiscal_number")`,
    );
    await q.query(
      `CREATE UNIQUE INDEX "UQ_pos_offline_numbers_sale" ON "pos_offline_numbers" ("pos_sale_id") WHERE "pos_sale_id" IS NOT NULL`,
    );
    await q.query(
      `CREATE INDEX "IDX_pos_offline_numbers_free" ON "pos_offline_numbers" ("organization_id", "terminal_id") WHERE "pos_sale_id" IS NULL`,
    );
    await q.query(
      `CREATE INDEX "IDX_pos_offline_numbers_sequence"
        ON "pos_offline_numbers" ("organization_id", "fiscal_document_type", "fiscal_series", "fiscal_sequence")
        WHERE "fiscal_sequence" IS NOT NULL`,
    );
    await q.query(`ALTER TABLE "pos_offline_numbers" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "pos_offline_numbers" FORCE ROW LEVEL SECURITY`);
    await q.query(`DROP POLICY IF EXISTS tenant_isolation ON "pos_offline_numbers"`);
    await q.query(`
      CREATE POLICY tenant_isolation ON "pos_offline_numbers"
        USING ("organization_id" = ${TENANT}) WITH CHECK ("organization_id" = ${TENANT})
    `);
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "pos_offline_numbers" TO virtex_app;
        END IF;
      END
      $$;
    `);
    await q.query(`ALTER TABLE "pos_sales" ADD COLUMN IF NOT EXISTS "offline_synced_at" timestamptz NULL`);
    // The same-tenant guard on the new foreign keys (migration SameTenantReferences).
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "pos_sales" DROP COLUMN IF EXISTS "offline_synced_at"`);
    await q.query(`DROP TABLE IF EXISTS "pos_offline_numbers"`);
  }
}
