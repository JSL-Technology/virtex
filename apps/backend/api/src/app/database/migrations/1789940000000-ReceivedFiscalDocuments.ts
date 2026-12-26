import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * What a company receives as an electronic receptor (audit 2026-12-10, C-04).
 *
 * The DGII requires every electronic issuer to expose two services to its suppliers and customers:
 * «Recepción» takes the e-CF a supplier issued to the company and answers with a signed acuse de
 * recibo (ARECF); «Aprobación comercial» takes a customer's verdict (ACECF) on an e-CF the company
 * issued (*Descripción Técnica Servicios Emisores Electrónicos*). Neither existed.
 *
 * `received_fiscal_documents` keeps each of them as received, with the answer given:
 *  - `kind` ECF: `status` RECEIVED or NOT_RECEIVED, with the ARECF motive in `reason_code` (1
 *    especificación, 2 firma, 3 duplicado, 4 RNC comprador) and the signed ARECF in
 *    `acknowledgement`;
 *  - `kind` ACECF: `status` ACCEPTED or REJECTED, the customer's reason in `rejection_reason`.
 *
 * A document is received once: a second copy of an e-CF already received is answered «envío
 * duplicado» and kept as NOT_RECEIVED, which is why the uniqueness leaves those rows out.
 */
export class ReceivedFiscalDocuments1789940000000 implements MigrationInterface {
  name = 'ReceivedFiscalDocuments1789940000000';

  public async up(q: QueryRunner): Promise<void> {
    const TENANT = `(NULLIF(current_setting('app.current_organization', true), ''))::uuid`;
    await q.query(`
      CREATE TABLE IF NOT EXISTS "received_fiscal_documents" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL,
        "country_code" varchar(2) NOT NULL,
        "kind" varchar(8) NOT NULL,
        "issuer_tax_id" varchar(11) NOT NULL,
        "buyer_tax_id" varchar(11) NULL,
        "document_number" varchar(13) NOT NULL,
        "document_type" varchar(2) NULL,
        "issue_date" date NULL,
        "total" numeric(18,2) NULL,
        "status" varchar(16) NOT NULL,
        "reason_code" smallint NULL,
        "rejection_reason" text NULL,
        "payload" text NOT NULL,
        "acknowledgement" text NULL,
        "received_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_received_fiscal_documents" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_received_fiscal_documents_kind" CHECK ("kind" IN ('ECF', 'ACECF')),
        CONSTRAINT "CHK_received_fiscal_documents_status" CHECK ("status" IN ('RECEIVED', 'NOT_RECEIVED', 'ACCEPTED', 'REJECTED')),
        CONSTRAINT "FK_received_fiscal_documents_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_received_fiscal_documents_document"
        ON "received_fiscal_documents" ("organization_id", "kind", "issuer_tax_id", "document_number")
        WHERE "status" <> 'NOT_RECEIVED'
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_received_fiscal_documents_org_received" ON "received_fiscal_documents" ("organization_id", "received_at")`,
    );
    await q.query(`ALTER TABLE "received_fiscal_documents" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "received_fiscal_documents" FORCE ROW LEVEL SECURITY`);
    await q.query(`DROP POLICY IF EXISTS tenant_isolation ON "received_fiscal_documents"`);
    await q.query(`
      CREATE POLICY tenant_isolation ON "received_fiscal_documents"
        USING ("organization_id" = ${TENANT}) WITH CHECK ("organization_id" = ${TENANT})
    `);
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "received_fiscal_documents" TO virtex_app;
        END IF;
      END
      $$;
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "received_fiscal_documents"`);
  }
}
