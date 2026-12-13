import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Delivery of an issued document to the buyer's own electronic service (audit 2026-12-12, N-01).
 *
 * The DGII's emisor-receptor model makes step 3 mandatory: once filed, the e-CF is sent to the
 * buyer's reception service, whose address the issuer reads from the authority's directory, and the
 * buyer answers with a signed acuse de recibo (ARECF). The product filed with the authority only.
 *
 * `fiscal_counterparty_deliveries` is the outbox of that step: one row per filed document that has a
 * counterparty to deliver to, written before anything is sent so an attempt is never invisible, with
 * the address used, the acknowledgement as received (the evidence the buyer has the document), its
 * verdict and the retry schedule. Market-neutral like `fiscal_submissions`: Colombia (acuse de
 * recibo), Brazil (manifestação) and others deliver to the buyer too; the regime writes its own codes.
 */
export class CounterpartyDelivery1790120000000 implements MigrationInterface {
  name = 'CounterpartyDelivery1790120000000';

  public async up(q: QueryRunner): Promise<void> {
    const TENANT = `(NULLIF(current_setting('app.current_organization', true), ''))::uuid`;

    await q.query(`
      CREATE TABLE "fiscal_counterparty_deliveries" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL,
        "submission_id" uuid NOT NULL,
        "country_code" varchar(2) NOT NULL,
        "fiscal_number" varchar(64) NOT NULL,
        "document_type" varchar(8) NULL,
        "counterparty_tax_id" varchar(32) NULL,
        "counterparty_name" varchar(255) NULL,
        "status" varchar(16) NOT NULL DEFAULT 'PENDING',
        "endpoint" text NULL,
        "acknowledgement" text NULL,
        "reason_code" varchar(8) NULL,
        "acknowledgement_verified" boolean NULL,
        "acknowledged_at" timestamptz NULL,
        "messages" jsonb NOT NULL DEFAULT '[]',
        "attempts" int NOT NULL DEFAULT 0,
        "next_attempt_at" timestamptz NULL,
        "leased_until" timestamptz NULL,
        "last_error" text NULL,
        "delivered_at" timestamptz NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_fiscal_counterparty_deliveries" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_fiscal_counterparty_deliveries_status"
          CHECK ("status" IN ('PENDING', 'DELIVERED', 'NOT_RECEIVED', 'NOT_ELECTRONIC', 'SKIPPED', 'FAILED')),
        CONSTRAINT "CHK_fiscal_counterparty_deliveries_delivered"
          CHECK (("status" = 'DELIVERED') = ("delivered_at" IS NOT NULL)),
        CONSTRAINT "FK_fiscal_counterparty_deliveries_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_fiscal_counterparty_deliveries_submission" FOREIGN KEY ("submission_id")
          REFERENCES "fiscal_submissions"("id") ON DELETE RESTRICT
      )`);
    // One delivery per filed document: the outbox is filled by a sweep that may run on several
    // replicas, and the second insert of the same document must be a no-op.
    await q.query(
      `CREATE UNIQUE INDEX "UQ_fiscal_counterparty_deliveries_submission" ON "fiscal_counterparty_deliveries" ("organization_id", "submission_id")`,
    );
    await q.query(
      `CREATE INDEX "IDX_fiscal_counterparty_deliveries_due" ON "fiscal_counterparty_deliveries" ("organization_id", "next_attempt_at")
        WHERE "status" = 'PENDING'`,
    );

    await q.query(`ALTER TABLE "fiscal_counterparty_deliveries" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "fiscal_counterparty_deliveries" FORCE ROW LEVEL SECURITY`);
    await q.query(`DROP POLICY IF EXISTS tenant_isolation ON "fiscal_counterparty_deliveries"`);
    await q.query(`
      CREATE POLICY tenant_isolation ON "fiscal_counterparty_deliveries"
        USING ("organization_id" = ${TENANT}) WITH CHECK ("organization_id" = ${TENANT})`);
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "fiscal_counterparty_deliveries" TO virtex_app;
        END IF;
      END
      $$;`);

    // A delivery points at a submission of the same company only.
    await q.query(`SELECT virtex_install_same_tenant_guards()`);

    // The acknowledgement is the evidence the buyer holds the document: kept like the filing itself.
    await q.query(`DROP TRIGGER IF EXISTS "trg_fiscal_counterparty_deliveries_fiscal_retention" ON "fiscal_counterparty_deliveries"`);
    await q.query(`
      CREATE TRIGGER "trg_fiscal_counterparty_deliveries_fiscal_retention" BEFORE DELETE ON "fiscal_counterparty_deliveries"
        FOR EACH ROW EXECUTE FUNCTION "virtex_guard_fiscal_record_delete"('created_at', '')`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`SET LOCAL virtex.fiscal_retention_override = 'on'`);
    await q.query(`DROP TABLE IF EXISTS "fiscal_counterparty_deliveries"`);
  }
}
