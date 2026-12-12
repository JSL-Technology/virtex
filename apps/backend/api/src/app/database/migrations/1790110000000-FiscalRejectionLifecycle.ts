import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * What happens after the authority rejects an electronic document (audit 2026-12-12, N-02).
 *
 * A rejected e-CF «no se considerará válido» and the issuer «deberá realizar un nuevo e-CF»
 * (*Informe Técnico e-CF*, §4). The DGII's answer says, in `secuenciaUtilizada`, whether the
 * rejected e-NCF was consumed or may be used again (*Descripción Técnica de Servicios*, consulta
 * de resultado). The product kept the rejection as a final state and nothing more: the sale stayed
 * in the 607 and the IT-1 under a number the authority holds void, and nothing could be done with
 * it. This migration gives the rejection its consequences:
 *
 *  - `fiscal_submissions.sequence_consumed`: the authority's `secuenciaUtilizada`, null where it
 *    did not say.
 *  - `fiscal_submission_rejections`: every rejected attempt, kept as it was sent and answered (the
 *    signed document, the messages, the raw answer), then how it was resolved: reissued under a new
 *    e-CF, or annulled. A submission is reset to be sent again; its rejected attempts stay here,
 *    held for the retention period like every fiscal record.
 *  - `fiscal_reusable_numbers`: a rejected number the authority did not consume, released when its
 *    document was annulled, handed out again before the range advances.
 *  - `pos_sales.fiscal_rejected_at`: a ticket voided for the same reason, out of the same index.
 *  - `invoices.cancellation_mode` admits `REJECTED`: a document annulled because the authority
 *    rejected it. Such a document never existed fiscally, so its number does not occupy the
 *    unique index: the next document may carry it, where the authority did not consume it.
 */
export class FiscalRejectionLifecycle1790110000000 implements MigrationInterface {
  name = 'FiscalRejectionLifecycle1790110000000';

  public async up(q: QueryRunner): Promise<void> {
    const TENANT = `(NULLIF(current_setting('app.current_organization', true), ''))::uuid`;

    await q.query(`ALTER TABLE "fiscal_submissions" ADD COLUMN IF NOT EXISTS "sequence_consumed" boolean NULL`);

    await q.query(`ALTER TABLE "invoices" DROP CONSTRAINT "CHK_invoices_cancellation_mode"`);
    await q.query(`
      ALTER TABLE "invoices" ADD CONSTRAINT "CHK_invoices_cancellation_mode"
        CHECK ("cancellation_mode" IS NULL OR "cancellation_mode" IN ('VOID', 'REPORTED', 'CREDIT_NOTE', 'REJECTED'))`);
    await q.query(`DROP INDEX IF EXISTS "UQ_invoices_org_fiscal_number"`);
    await q.query(`
      CREATE UNIQUE INDEX "UQ_invoices_org_fiscal_number"
        ON "invoices" ("organization_id", "fiscal_number")
        WHERE "fiscal_number" IS NOT NULL AND "cancellation_mode" IS DISTINCT FROM 'REJECTED'`);

    await q.query(`ALTER TABLE "pos_sales" ADD COLUMN IF NOT EXISTS "fiscal_rejected_at" timestamptz NULL`);
    await q.query(`DROP INDEX IF EXISTS "UQ_pos_sales_org_fiscal_number"`);
    await q.query(`
      CREATE UNIQUE INDEX "UQ_pos_sales_org_fiscal_number"
        ON "pos_sales" ("organization_id", "fiscal_number")
        WHERE "fiscal_number" IS NOT NULL AND "fiscal_rejected_at" IS NULL`);

    await q.query(`
      CREATE TABLE "fiscal_submission_rejections" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL,
        "submission_id" uuid NOT NULL,
        "invoice_id" uuid NULL,
        "pos_sale_id" uuid NULL,
        "pos_sale_return_id" uuid NULL,
        "fiscal_number" varchar(64) NULL,
        "document_type" varchar(8) NULL,
        "tracking_id" varchar(128) NULL,
        "document_key" varchar(128) NULL,
        "payload" text NULL,
        "messages" jsonb NOT NULL DEFAULT '[]',
        "response" jsonb NULL,
        "sequence_consumed" boolean NULL,
        "rejected_at" timestamptz NOT NULL,
        "resolution" varchar(16) NULL,
        "resolved_at" timestamptz NULL,
        "resolved_fiscal_number" varchar(64) NULL,
        "resolved_by" uuid NULL,
        "resolution_reason" text NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_fiscal_submission_rejections" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_fiscal_submission_rejections_resolution"
          CHECK ("resolution" IS NULL OR "resolution" IN ('REISSUED', 'ANNULLED')),
        CONSTRAINT "CHK_fiscal_submission_rejections_resolved"
          CHECK (("resolution" IS NULL) = ("resolved_at" IS NULL)),
        CONSTRAINT "FK_fiscal_submission_rejections_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_fiscal_submission_rejections_submission" FOREIGN KEY ("submission_id")
          REFERENCES "fiscal_submissions"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_fiscal_submission_rejections_invoice" FOREIGN KEY ("invoice_id")
          REFERENCES "invoices"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_fiscal_submission_rejections_pos_sale" FOREIGN KEY ("pos_sale_id")
          REFERENCES "pos_sales"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_fiscal_submission_rejections_pos_sale_return" FOREIGN KEY ("pos_sale_return_id")
          REFERENCES "pos_sale_returns"("id") ON DELETE RESTRICT,
        CONSTRAINT "CHK_fiscal_submission_rejections_one_document"
          CHECK (num_nonnulls("invoice_id", "pos_sale_id", "pos_sale_return_id") = 1)
      )`);
    await q.query(
      `CREATE INDEX "IDX_fiscal_submission_rejections_submission" ON "fiscal_submission_rejections" ("submission_id", "rejected_at")`,
    );
    await q.query(
      `CREATE INDEX "IDX_fiscal_submission_rejections_invoice" ON "fiscal_submission_rejections" ("invoice_id") WHERE "invoice_id" IS NOT NULL`,
    );

    await q.query(`
      CREATE TABLE "fiscal_reusable_numbers" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL,
        "country_code" varchar(2) NOT NULL,
        "document_type" varchar(8) NOT NULL,
        "series" varchar(16) NOT NULL DEFAULT '',
        "sequence" bigint NOT NULL,
        "fiscal_number" varchar(64) NOT NULL,
        "valid_until" date NULL,
        "released_at" timestamptz NOT NULL DEFAULT now(),
        "released_from_submission_id" uuid NULL,
        "reused_at" timestamptz NULL,
        CONSTRAINT "PK_fiscal_reusable_numbers" PRIMARY KEY ("id"),
        CONSTRAINT "FK_fiscal_reusable_numbers_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "UQ_fiscal_reusable_numbers_number" ON "fiscal_reusable_numbers" ("organization_id", "fiscal_number")`,
    );
    await q.query(
      `CREATE INDEX "IDX_fiscal_reusable_numbers_free" ON "fiscal_reusable_numbers" ("organization_id", "country_code", "document_type", "sequence")
        WHERE "reused_at" IS NULL`,
    );

    for (const table of ['fiscal_submission_rejections', 'fiscal_reusable_numbers']) {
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

    // A rejected attempt points at its submission and its document of the same company only.
    await q.query(`SELECT virtex_install_same_tenant_guards()`);

    // A rejected attempt is evidence of what was declared: held like the submission it came from.
    await q.query(`DROP TRIGGER IF EXISTS "trg_fiscal_submission_rejections_fiscal_retention" ON "fiscal_submission_rejections"`);
    await q.query(`
      CREATE TRIGGER "trg_fiscal_submission_rejections_fiscal_retention" BEFORE DELETE ON "fiscal_submission_rejections"
        FOR EACH ROW EXECUTE FUNCTION "virtex_guard_fiscal_record_delete"('created_at', '')`);
  }

  public async down(q: QueryRunner): Promise<void> {
    // A number reused after its rejection sits on two documents: one annulled for the rejection, the
    // live one. The old index cannot hold them, and no rewrite of fiscal records is done to force it.
    const [reused] = await q.query(`
      SELECT count(*)::int AS n FROM (
        SELECT 1 FROM "invoices" WHERE "fiscal_number" IS NOT NULL GROUP BY "organization_id", "fiscal_number" HAVING count(*) > 1
        UNION ALL
        SELECT 1 FROM "pos_sales" WHERE "fiscal_number" IS NOT NULL GROUP BY "organization_id", "fiscal_number" HAVING count(*) > 1
      ) d`);
    if (Number(reused?.n ?? 0) > 0) {
      throw new Error(
        `FiscalRejectionLifecycle: ${reused.n} fiscal number(s) were reissued after a rejection; ` +
          'reverting would leave them on two documents. Not reverted.',
      );
    }
    await q.query(`SET LOCAL virtex.fiscal_retention_override = 'on'`);
    await q.query(`DROP TABLE IF EXISTS "fiscal_reusable_numbers"`);
    await q.query(`DROP TABLE IF EXISTS "fiscal_submission_rejections"`);
    await q.query(`DROP INDEX IF EXISTS "UQ_pos_sales_org_fiscal_number"`);
    await q.query(`
      CREATE UNIQUE INDEX "UQ_pos_sales_org_fiscal_number"
        ON "pos_sales" ("organization_id", "fiscal_number") WHERE "fiscal_number" IS NOT NULL`);
    await q.query(`ALTER TABLE "pos_sales" DROP COLUMN IF EXISTS "fiscal_rejected_at"`);
    await q.query(`DROP INDEX IF EXISTS "UQ_invoices_org_fiscal_number"`);
    await q.query(`
      CREATE UNIQUE INDEX "UQ_invoices_org_fiscal_number"
        ON "invoices" ("organization_id", "fiscal_number")
        WHERE "fiscal_number" IS NOT NULL`);
    await q.query(`ALTER TABLE "invoices" DROP CONSTRAINT "CHK_invoices_cancellation_mode"`);
    await q.query(`
      ALTER TABLE "invoices" ADD CONSTRAINT "CHK_invoices_cancellation_mode"
        CHECK ("cancellation_mode" IS NULL OR "cancellation_mode" IN ('VOID', 'REPORTED', 'CREDIT_NOTE'))`);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP COLUMN IF EXISTS "sequence_consumed"`);
  }
}
