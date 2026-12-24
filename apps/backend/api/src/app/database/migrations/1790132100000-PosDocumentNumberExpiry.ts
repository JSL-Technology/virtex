import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The till's e-CF declares when the authorisation of its number expires (QA-06).
 *
 * The Dominican e-CF carries `FechaVencimientoSecuencia` on every type but the 32 and the 34. An
 * invoice stamps it when its number is drawn (`invoices.fiscal_number_expires_at`); a till sale
 * and a till return never did — the assignment carried it, nothing stored it — so the till's E31
 * was built without it, refused by the pre-flight check on every attempt with «the range has no
 * expiry date» although it had one, and never reached the DGII (QA 19-dic-2026: E310000000003).
 *
 *  - `pos_sales.fiscal_number_expires_at` and `pos_sale_returns.fiscal_number_expires_at`, stamped
 *    when the number is drawn from now on.
 *  - Filled for the documents already issued, from the range each number was drawn from — the
 *    company's own country, type, series and the consecutive inside the range.
 *  - The till documents this left in error for that reason alone, and that never left (no handle,
 *    no send), are due again: the cause is gone, and they are owed to the authority. Nothing else
 *    in the outbox is touched.
 */
export class PosDocumentNumberExpiry1790132100000 implements MigrationInterface {
  name = 'PosDocumentNumberExpiry1790132100000';

  public async up(q: QueryRunner): Promise<void> {
    for (const table of ['pos_sales', 'pos_sale_returns']) {
      await q.query(`ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "fiscal_number_expires_at" date NULL`);
      await q.query(`
        COMMENT ON COLUMN "${table}"."fiscal_number_expires_at" IS
          'Expiry of the authorisation that covers fiscal_number, stamped when it was drawn (FechaVencimientoSecuencia of the e-CF).'
      `);
      await q.query(`
        UPDATE "${table}" d
           SET "fiscal_number_expires_at" = r."valid_until"
          FROM "fiscal_document_ranges" r, "organizations" o
         WHERE d."fiscal_number_expires_at" IS NULL
           AND d."fiscal_sequence" IS NOT NULL
           AND o."id" = d."organization_id"
           AND r."organization_id" = d."organization_id"
           AND r."country_code" = upper(o."country")
           AND r."document_type" = d."fiscal_document_type"
           AND r."series" = COALESCE(d."fiscal_series", '')
           AND d."fiscal_sequence" BETWEEN r."starts_at" AND r."ends_at"
           AND r."valid_until" IS NOT NULL
      `);
    }

    // Due again: what failed only because the expiry was missing, and never left.
    await q.query(`
      UPDATE "fiscal_submissions"
         SET "next_attempt_at" = NULL, "review_required_at" = NULL, "status_polls" = 0, "updated_at" = now()
       WHERE "status" = 'ERROR'
         AND ("pos_sale_id" IS NOT NULL OR "pos_sale_return_id" IS NOT NULL)
         AND "tracking_id" IS NULL AND "sent_at" IS NULL
         AND "last_error" LIKE '%einvoicing.do.range_authorization_has_no_expiry_date%'
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    // The outbox rows re-armed are not put back in error: they were owed to the authority either way.
    for (const table of ['pos_sales', 'pos_sale_returns']) {
      await q.query(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "fiscal_number_expires_at"`);
    }
  }
}
