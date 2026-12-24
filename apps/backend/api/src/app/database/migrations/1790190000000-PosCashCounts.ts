import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The till's drawer counted by denomination (doc 15, V5 — Retail, Pharma, Food).
 *
 * A shift kept one number for its opening float and one for its cash-up: what the cashier typed.
 * A difference could be posted (INV-03) but not traced — a 500 counted as a 50 and a missing 450
 * look the same as a total. Now the count is kept as it was made:
 *
 *  - `pos_shift_cash_counts`: one row per note or coin counted, at the opening (the float handed
 *    over) or at the closing (the cash-up), with who counted it. The rows of a stage add up to the
 *    shift's `openingBalance` or `closingBalance`; the server writes both in one transaction. Only
 *    lines with a quantity are kept. Append-only: the application role inserts and reads, never
 *    changes, so a count cannot be retouched after the shift's variance was posted.
 *  - `organization_settings.pos_require_cash_count_by_denomination`: whether the company requires
 *    the breakdown. False for every company, existing or new: a total stays enough until the
 *    company decides otherwise, and every cashier may count by denomination either way.
 *
 * Existing shifts keep their totals and have no breakdown. Idempotent.
 */
export class PosCashCounts1790190000000 implements MigrationInterface {
  name = 'PosCashCounts1790190000000';

  public async up(q: QueryRunner): Promise<void> {
    const TENANT = `(NULLIF(current_setting('app.current_organization', true), ''))::uuid`;
    await q.query(`
      CREATE TABLE IF NOT EXISTS "pos_shift_cash_counts" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "organization_id" uuid NOT NULL,
        "shift_id" uuid NOT NULL,
        "stage" character varying(8) NOT NULL,
        "form" character varying(4) NOT NULL,
        "denomination" numeric(14,2) NOT NULL,
        "quantity" integer NOT NULL,
        "counted_by" uuid,
        "counted_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_pos_shift_cash_counts" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_pos_shift_cash_counts_stage" CHECK ("stage" IN ('OPENING', 'CLOSING')),
        CONSTRAINT "CHK_pos_shift_cash_counts_form" CHECK ("form" IN ('NOTE', 'COIN')),
        CONSTRAINT "CHK_pos_shift_cash_counts_denomination" CHECK ("denomination" > 0),
        CONSTRAINT "CHK_pos_shift_cash_counts_quantity" CHECK ("quantity" > 0),
        CONSTRAINT "FK_pos_shift_cash_counts_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_pos_shift_cash_counts_shift" FOREIGN KEY ("shift_id")
          REFERENCES "pos_shifts"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_pos_shift_cash_counts_line"
        ON "pos_shift_cash_counts" ("shift_id", "stage", "form", "denomination")
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS "IDX_pos_shift_cash_counts_org_shift" ON "pos_shift_cash_counts" ("organization_id", "shift_id")
    `);
    await q.query(`ALTER TABLE "pos_shift_cash_counts" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "pos_shift_cash_counts" FORCE ROW LEVEL SECURITY`);
    await q.query(`DROP POLICY IF EXISTS tenant_isolation ON "pos_shift_cash_counts"`);
    await q.query(`
      CREATE POLICY tenant_isolation ON "pos_shift_cash_counts"
        USING ("organization_id" = ${TENANT}) WITH CHECK ("organization_id" = ${TENANT})
    `);
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT, INSERT ON "pos_shift_cash_counts" TO virtex_app;
          REVOKE UPDATE, DELETE ON "pos_shift_cash_counts" FROM virtex_app;
        END IF;
      END
      $$;
    `);
    // The owner corrects the rows of every company, here and in later migrations, without being a superuser.
    await q.query(`SELECT virtex_let_owner_maintain()`);

    await q.query(`
      ALTER TABLE "organization_settings"
        ADD COLUMN IF NOT EXISTS "pos_require_cash_count_by_denomination" boolean NOT NULL DEFAULT false`);

    // The same-tenant guard on the new foreign key (migration SameTenantReferences).
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "organization_settings" DROP COLUMN IF EXISTS "pos_require_cash_count_by_denomination"`);
    await q.query(`DROP TABLE IF EXISTS "pos_shift_cash_counts"`);
  }
}
