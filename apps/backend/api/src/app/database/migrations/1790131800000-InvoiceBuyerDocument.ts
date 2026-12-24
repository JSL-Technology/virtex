import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Which document the buyer's identifier is, frozen on the document with the identifier itself
 * (QA 2026-12-19, QA-04).
 *
 * An invoice froze the buyer's NUMBER (`customer_tax_id`) but not what kind of number it was. The
 * Dominican e-CF tells the two apart in two elements: a Dominican RNC or cédula travels as
 * `RNCComprador`, anything else as `IdentificadorExtranjero` (Formato e-CF v1.0, notas 5 y 8). With
 * only the number to go on, the adapter stripped a passport `X1234567` to the digits `1234567` and
 * sent it as an RNC, which the XSD refuses, so no export to a foreign buyer could be issued. The 607
 * did the same and filed the passport as a seven-digit number.
 *
 * Reading the kind from the customer record at send time would not do: the identifier is frozen at
 * issuance, and a customer edited afterwards (a passport replaced by an RNC) would have the old
 * number sent as the new kind. So the kind is frozen beside the number:
 *
 *   - `customer_tax_id_type` and `customer_tax_id_country`: the identity-document catalogue's key,
 *     as `customers` stores it (`identity_document_type_code`, `identity_document_country`). Both
 *     or neither, as there.
 *   - `customer_country`: where the buyer is, for the elements that state it (`PaisComprador` of the
 *     e-CF 46). Two letters, ISO 3166-1.
 *
 * Backfilled from the customer only where the frozen number is still the customer's: a document
 * whose customer has since changed identifier keeps an unknown kind rather than a wrong one, and
 * the readers fall back to the shape of the number for it.
 */
export class InvoiceBuyerDocument1790131800000 implements MigrationInterface {
  name = 'InvoiceBuyerDocument1790131800000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "invoices"
        ADD COLUMN IF NOT EXISTS "customer_tax_id_type" character varying(32),
        ADD COLUMN IF NOT EXISTS "customer_tax_id_country" character(2),
        ADD COLUMN IF NOT EXISTS "customer_country" character(2)
    `);
    await q.query(`
      DO $$ BEGIN
        ALTER TABLE "invoices"
          ADD CONSTRAINT "CK_invoices_customer_tax_id_document"
          CHECK (("customer_tax_id_type" IS NULL AND "customer_tax_id_country" IS NULL)
              OR ("customer_tax_id_type" IS NOT NULL AND "customer_tax_id_country" IS NOT NULL
                  AND "customer_tax_id" IS NOT NULL));
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    `);
    await q.query(`
      DO $$ BEGIN
        ALTER TABLE "invoices"
          ADD CONSTRAINT "CK_invoices_customer_country"
          CHECK ("customer_country" IS NULL OR "customer_country" ~ '^[A-Z]{2}$');
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    `);
    // The guard on issued invoices (virtex_guard_issued_invoice) protects amounts, dates and
    // numbering, not these columns, so the backfill reaches issued documents too.
    await q.query(`
      UPDATE "invoices" i
         SET "customer_tax_id_type" = c."identity_document_type_code",
             "customer_tax_id_country" = c."identity_document_country"
        FROM "customers" c
       WHERE c."id" = i."customer_id"
         AND c."organization_id" = i."organization_id"
         AND i."customer_tax_id_type" IS NULL
         AND i."customer_tax_id" IS NOT NULL
         AND c."identity_document_type_code" IS NOT NULL
         AND c."taxId" = i."customer_tax_id"
    `);
    await q.query(`
      UPDATE "invoices" i
         SET "customer_country" = upper(trim(c."country"))
        FROM "customers" c
       WHERE c."id" = i."customer_id"
         AND c."organization_id" = i."organization_id"
         AND i."customer_country" IS NULL
         AND upper(trim(c."country")) ~ '^[A-Z]{2}$'
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "invoices" DROP CONSTRAINT IF EXISTS "CK_invoices_customer_country"`);
    await q.query(`ALTER TABLE "invoices" DROP CONSTRAINT IF EXISTS "CK_invoices_customer_tax_id_document"`);
    await q.query(`
      ALTER TABLE "invoices"
        DROP COLUMN IF EXISTS "customer_country",
        DROP COLUMN IF EXISTS "customer_tax_id_country",
        DROP COLUMN IF EXISTS "customer_tax_id_type"
    `);
  }
}
