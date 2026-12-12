import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Returns of till sales, with the credit note the authority requires (audit 2026-12-10, #18).
 *
 * A till sale whose comprobante is electronic cannot be voided (its E32 is owed to the DGII); the
 * goods come back, and the money goes back, only against a Nota de Crédito Electrónica (E34) that
 * cites it (*Informe Técnico e-CF* §10; Norma General 01-2020). Until now the till refused the void
 * and offered nothing else, so a customer's return could not be recorded at all.
 *
 * `pos_sale_returns` is one return: which lines and how many, what was refunded and how, from which
 * drawer, why, and the credit note's own number. The amounts are positive, as a credit note's are.
 * A return made more than thirty days after the sale refunds the price only, without the ITBIS
 * (Reglamento 293-11, arts. 8 and 28; DGII consultas 18-2024 and 5-2025): `tax` is then zero and
 * `late` says why.
 *
 * `fiscal_submissions` transmits it like any other document: one more owner, still exactly one per
 * row. `pos_shifts` counts what its drawer paid out, so its close squares.
 */
export class PosSaleReturns1790010000000 implements MigrationInterface {
  name = 'PosSaleReturns1790010000000';

  public async up(q: QueryRunner): Promise<void> {
    const TENANT = `(NULLIF(current_setting('app.current_organization', true), ''))::uuid`;
    await q.query(`
      CREATE TABLE "pos_sale_returns" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL,
        "pos_sale_id" uuid NOT NULL,
        "shift_id" uuid NOT NULL,
        "branch_id" uuid NULL,
        "terminal_id" varchar(120) NOT NULL,
        "items" jsonb NOT NULL,
        "subtotal" numeric(14,2) NOT NULL,
        "tax" numeric(14,2) NOT NULL,
        "total" numeric(14,2) NOT NULL,
        "refund_method" varchar(16) NOT NULL,
        "full_return" boolean NOT NULL,
        "late" boolean NOT NULL DEFAULT false,
        "reason" varchar(500) NOT NULL,
        "fiscal_number" varchar(19) NULL,
        "fiscal_document_type" varchar(8) NULL,
        "fiscal_sequence" bigint NULL,
        "fiscal_series" varchar(16) NULL,
        "journal_entry_id" uuid NULL,
        "cost_journal_entry_id" uuid NULL,
        "cost_of_return" numeric(14,2) NOT NULL DEFAULT 0,
        "returned_by" uuid NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_pos_sale_returns" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_pos_sale_returns_amounts" CHECK (
          "subtotal" >= 0 AND "tax" >= 0 AND "total" > 0 AND "cost_of_return" >= 0 AND "total" = "subtotal" + "tax"
        ),
        CONSTRAINT "CHK_pos_sale_returns_late_has_no_tax" CHECK (NOT "late" OR "tax" = 0),
        CONSTRAINT "CHK_pos_sale_returns_refund_method" CHECK ("refund_method" IN ('cash', 'card', 'transfer', 'other')),
        CONSTRAINT "CHK_pos_sale_returns_reason" CHECK (length(btrim("reason")) >= 3),
        CONSTRAINT "CHK_pos_sale_returns_items" CHECK (jsonb_typeof("items") = 'array' AND jsonb_array_length("items") > 0),
        CONSTRAINT "FK_pos_sale_returns_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_pos_sale_returns_sale" FOREIGN KEY ("pos_sale_id")
          REFERENCES "pos_sales"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_pos_sale_returns_shift" FOREIGN KEY ("shift_id")
          REFERENCES "pos_shifts"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_pos_sale_returns_branch" FOREIGN KEY ("branch_id")
          REFERENCES "branches"("id") ON DELETE NO ACTION
      )
    `);
    await q.query(`CREATE INDEX "IDX_pos_sale_returns_sale" ON "pos_sale_returns" ("organization_id", "pos_sale_id")`);
    await q.query(`CREATE INDEX "IDX_pos_sale_returns_shift" ON "pos_sale_returns" ("organization_id", "shift_id")`);
    await q.query(`CREATE INDEX "IDX_pos_sale_returns_created" ON "pos_sale_returns" ("organization_id", "created_at")`);
    // A comprobante is issued once, whichever document carries it.
    await q.query(
      `CREATE UNIQUE INDEX "UQ_pos_sale_returns_org_fiscal_number" ON "pos_sale_returns" ("organization_id", "fiscal_number")
        WHERE "fiscal_number" IS NOT NULL`,
    );
    await q.query(
      `CREATE INDEX "IDX_pos_sale_returns_fiscal_sequence"
        ON "pos_sale_returns" ("organization_id", "fiscal_document_type", "fiscal_series", "fiscal_sequence")
        WHERE "fiscal_sequence" IS NOT NULL`,
    );
    await q.query(`ALTER TABLE "pos_sale_returns" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "pos_sale_returns" FORCE ROW LEVEL SECURITY`);
    await q.query(`DROP POLICY IF EXISTS tenant_isolation ON "pos_sale_returns"`);
    await q.query(`
      CREATE POLICY tenant_isolation ON "pos_sale_returns"
        USING ("organization_id" = ${TENANT}) WITH CHECK ("organization_id" = ${TENANT})
    `);
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "pos_sale_returns" TO virtex_app;
        END IF;
      END
      $$;
    `);

    await q.query(`
      ALTER TABLE "pos_shifts"
        ADD COLUMN "refunds_total" numeric(14,2) NOT NULL DEFAULT 0,
        ADD COLUMN "refunds_count" integer NOT NULL DEFAULT 0,
        ADD COLUMN "cash_refunds_total" numeric(14,2) NOT NULL DEFAULT 0
    `);

    await q.query(`ALTER TABLE "fiscal_submissions" ADD COLUMN "pos_sale_return_id" uuid NULL`);
    await q.query(`
      ALTER TABLE "fiscal_submissions"
        ADD CONSTRAINT "FK_fiscal_submissions_pos_sale_return" FOREIGN KEY ("pos_sale_return_id")
        REFERENCES "pos_sale_returns"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
    `);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP CONSTRAINT "CHK_fiscal_submissions_one_document"`);
    await q.query(`
      ALTER TABLE "fiscal_submissions"
        ADD CONSTRAINT "CHK_fiscal_submissions_one_document"
        CHECK (num_nonnulls("invoice_id", "pos_sale_id", "pos_sale_return_id") = 1)
    `);
    await q.query(
      `CREATE UNIQUE INDEX "UQ_fiscal_submissions_pos_sale_return" ON "fiscal_submissions" ("pos_sale_return_id")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DELETE FROM "fiscal_submissions" WHERE "pos_sale_return_id" IS NOT NULL`);
    await q.query(`DROP INDEX IF EXISTS "UQ_fiscal_submissions_pos_sale_return"`);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP CONSTRAINT "CHK_fiscal_submissions_one_document"`);
    await q.query(`
      ALTER TABLE "fiscal_submissions"
        ADD CONSTRAINT "CHK_fiscal_submissions_one_document" CHECK (num_nonnulls("invoice_id", "pos_sale_id") = 1)
    `);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP CONSTRAINT "FK_fiscal_submissions_pos_sale_return"`);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP COLUMN "pos_sale_return_id"`);
    await q.query(`
      ALTER TABLE "pos_shifts"
        DROP COLUMN "cash_refunds_total",
        DROP COLUMN "refunds_count",
        DROP COLUMN "refunds_total"
    `);
    await q.query(`DROP TABLE IF EXISTS "pos_sale_returns"`);
  }
}
