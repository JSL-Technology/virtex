import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Purchase lines name the tax they bear (ARQ-05).
 *
 * A purchase line carried only a rate, chosen by the client and multiplied as sent: nothing tied it
 * to the company's tax catalogue, so the input tax the company deducts rested on a number. Each
 * purchasing line — order, supplier's quote, agreement, supplier's bill — now has `tax_id`, the
 * catalogue tax it bears; the rate stays on the line as the record of what was charged, derived
 * from the tax when one is named and checked against the rates in force when not.
 *
 * ## The existing lines
 *
 * A line is linked to a tax only where the link is certain: its rate is that of exactly one
 * percentage tax of its company. A rate two taxes share, or that no tax carries, is left unlinked
 * and listed in `purchase_tax_rate_exceptions` — the report to map them by hand before the rates of
 * new documents are held to the catalogue. Nothing is guessed, and no amount changes.
 */
export class PurchaseLineTaxes1789960000000 implements MigrationInterface {
  name = 'PurchaseLineTaxes1789960000000';

  public async up(q: QueryRunner): Promise<void> {
    for (const [table, fk] of TABLES) {
      await q.query(`ALTER TABLE "${table}" ADD COLUMN "tax_id" uuid`);
      await q.query(`
        ALTER TABLE "${table}" ADD CONSTRAINT "${fk}"
          FOREIGN KEY ("tax_id") REFERENCES "taxes"("id") ON DELETE SET NULL`);
      await q.query(`CREATE INDEX "IDX_${table}_tax" ON "${table}" ("tax_id") WHERE "tax_id" IS NOT NULL`);
    }

    // The one tax of the company at each rate, where there is exactly one.
    const unique = `
      SELECT "organization_id", "rate" / 100 AS "fraction", (array_agg("id"))[1] AS "id"
        FROM "taxes"
       WHERE "type" = 'Porcentaje'
       GROUP BY "organization_id", "rate"
      HAVING count(*) = 1`;
    for (const [table] of TABLES.filter(([t]) => t !== 'vendor_bill_line')) {
      await q.query(`
        UPDATE "${table}" AS l SET "tax_id" = t."id"
          FROM (${unique}) AS t
         WHERE t."organization_id" = l."organization_id" AND t."fraction" = l."tax_rate" AND l."tax_rate" > 0`);
    }
    await q.query(`
      UPDATE "vendor_bill_line" AS l SET "tax_id" = t."id"
        FROM "vendor_bills" AS b, (${unique}) AS t
       WHERE b."id" = l."vendorBillId" AND t."organization_id" = b."organization_id"
         AND t."fraction" = l."tax_rate" AND l."tax_rate" > 0`);

    // A tax of another company is never named: the reference joins rows of one tenant.
    await q.query(`SELECT virtex_install_same_tenant_guards()`);

    // The lines still to map: a rate above zero with no tax named. `security_invoker`, so a tenant
    // reading it sees only its own lines, under the RLS of the tables beneath.
    await q.query(`
      CREATE VIEW "purchase_tax_rate_exceptions" WITH (security_invoker = true) AS
        SELECT 'purchase_order_lines'::text AS "source", l."organization_id", l."order_id" AS "document_id", l."id" AS "line_id", l."tax_rate"
          FROM "purchase_order_lines" l WHERE l."tax_id" IS NULL AND l."tax_rate" > 0
        UNION ALL
        SELECT 'supplier_quote_lines', l."organization_id", l."quote_id", l."id", l."tax_rate"
          FROM "supplier_quote_lines" l WHERE l."tax_id" IS NULL AND l."tax_rate" > 0
        UNION ALL
        SELECT 'purchase_agreement_lines', l."organization_id", l."agreement_id", l."id", l."tax_rate"
          FROM "purchase_agreement_lines" l WHERE l."tax_id" IS NULL AND l."tax_rate" > 0
        UNION ALL
        SELECT 'vendor_bill_line', b."organization_id", b."id", l."id", l."tax_rate"
          FROM "vendor_bill_line" l JOIN "vendor_bills" b ON b."id" = l."vendorBillId"
         WHERE l."tax_id" IS NULL AND l."tax_rate" > 0`);
    await q.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT ON "purchase_tax_rate_exceptions" TO virtex_app;
        END IF;
      END $$`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP VIEW IF EXISTS "purchase_tax_rate_exceptions"`);
    for (const [table, fk] of TABLES) {
      await q.query(`
        DO $$ BEGIN
          EXECUTE format('DROP TRIGGER IF EXISTS %I ON "${table}"', 'tg_same_tenant_' || substr(md5('${fk}'), 1, 24));
        END $$`);
      await q.query(`DROP INDEX IF EXISTS "IDX_${table}_tax"`);
      await q.query(`ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "${fk}"`);
      await q.query(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "tax_id"`);
    }
  }
}

const TABLES: ReadonlyArray<readonly [table: string, fk: string]> = [
  ['purchase_order_lines', 'FK_purchase_order_lines_tax'],
  ['supplier_quote_lines', 'FK_supplier_quote_lines_tax'],
  ['purchase_agreement_lines', 'FK_purchase_agreement_lines_tax'],
  ['vendor_bill_line', 'FK_vendor_bill_line_tax'],
];
