import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * L-8c — a purchase bill names its supplier as the supplier's document named them: the number with
 * the document it is and the state that issued it, frozen with the bill.
 *
 * A bill held only `vendor_id`. Every reader went to the live supplier:
 * - the purchases returns (`PurchaseFiscalRecordsProvider`) took the supplier's name, number and
 *   country as the supplier record said when the return ran, so correcting a supplier rewrote the
 *   606 of every month already filed;
 * - the 606 then read the number's shape for its «tipo de identificación» (nine digits an RNC,
 *   eleven a cédula, anything else a 3), and the IT-1 took eleven digits for a person's services;
 * - `issuer_tax_key`, which keeps a supplier's comprobante from being recorded twice, was copied
 *   from the supplier at insert, and no other column on the bill said which number it was.
 *
 * After this migration `vendor_bills` carries:
 * - `supplier_name`, never blank;
 * - `supplier_tax_id`, `supplier_tax_id_type`, `supplier_tax_id_country`: a number, its document
 *   and the state that issued it, or none of them (`CK_vendor_bills_supplier_tax_id_document`),
 *   a document the catalogue declares (`FK_vendor_bills_supplier_tax_id_document`);
 * - `supplier_country`, ISO 3166-1 alpha-2 where the supplier is established, or null where the
 *   supplier never said (`CK_vendor_bills_supplier_country`). The supplier's own column holds the
 *   same form (`CK_suppliers_country`): it was checked only for its length, so `do` passed, and
 *   the 609 compared it upper-cased while the E47 compared it as stored;
 * - `issuer_tax_key`, computed from the bill's own number, so the duplicate check judges the
 *   document by the number it carries;
 * - `TR_vendor_bills_supplier_frozen`: once a bill leaves its draft, who it was with does not
 *   change, the supplier included (`vendor_id`). A wrong supplier is corrected by voiding the bill
 *   and recording it again. One exception is the purchase the company documents itself, while no
 *   document of its own for it has been accepted: the authority rejected it, or a contingency's paper
 *   document is being replaced, and the document is built again from the supplier as corrected on
 *   their record. The bill then takes the supplier's record again, exactly as it stands, and nothing
 *   else: the trigger compares the new values with the supplier's row. `virtex.fiscal_retention_override`
 *   is the deliberate exception, as for every fiscal record.
 *
 * Existing rows take their supplier's identity. Where the supplier's number is no longer the one
 * the bill was recorded with (`issuer_tax_key`), which document it was is not recoverable, and the
 * migration stops, naming the bills.
 *
 * Deployment: a single step; the application that writes the supplier with the bill ships with
 * it. Recovery: `down` restores the previous key function, drops the columns and the suppliers'
 * country check; the bills keep `vendor_id`, which is what the previous version reads, and the
 * suppliers keep their country upper-cased.
 */
export class PurchaseBillsStateTheirSupplier1790204300000 implements MigrationInterface {
  name = 'PurchaseBillsStateTheirSupplier1790204300000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const changed: Array<{ id: string }> = await queryRunner.query(
      `SELECT b.id::text AS id
         FROM vendor_bills b
         JOIN suppliers s ON s.id = b.vendor_id
        WHERE b.issuer_tax_key IS DISTINCT FROM s.tax_id_key
        ORDER BY b.id`,
    );
    if (changed.length > 0) {
      throw new Error(
        `PurchaseBillsStateTheirSupplier: ${changed.length} bill(s) were recorded with a number their supplier no longer holds; ` +
          `which document each carried cannot be told from the supplier. State it on each bill, then run this again: ` +
          changed.map((row) => row.id).join(', '),
      );
    }
    // A country written in lower case is the same country; anything else is not a country.
    await queryRunner.query(
      `UPDATE suppliers SET country = upper(btrim(country))
        WHERE country IS NOT NULL AND country <> upper(btrim(country)) AND upper(btrim(country)) ~ '^[A-Z]{2}$'`,
    );
    const unknown: Array<{ id: string }> = await queryRunner.query(
      `SELECT id::text AS id FROM suppliers WHERE country IS NOT NULL AND country !~ '^[A-Z]{2}$' ORDER BY id`,
    );
    if (unknown.length > 0) {
      throw new Error(
        `PurchaseBillsStateTheirSupplier: ${unknown.length} supplier(s) have a country that is not an ISO 3166-1 code; ` +
          `correct each, then run this again: ` +
          unknown.map((row) => row.id).join(', '),
      );
    }
    await queryRunner.query(
      `ALTER TABLE suppliers ADD CONSTRAINT "CK_suppliers_country" CHECK (country IS NULL OR country ~ '^[A-Z]{2}$')`,
    );

    await queryRunner.query(
      `ALTER TABLE vendor_bills
         ADD COLUMN supplier_name varchar,
         ADD COLUMN supplier_tax_id varchar,
         ADD COLUMN supplier_tax_id_type varchar(32),
         ADD COLUMN supplier_tax_id_country char(2),
         ADD COLUMN supplier_country char(2)`,
    );
    await queryRunner.query(
      `UPDATE vendor_bills b
          SET supplier_name = s.name,
              supplier_tax_id = s."taxId",
              supplier_tax_id_type = s.identity_document_type_code,
              supplier_tax_id_country = s.identity_document_country,
              supplier_country = s.country
         FROM suppliers s
        WHERE s.id = b.vendor_id`,
    );
    await queryRunner.query(
      `ALTER TABLE vendor_bills ALTER COLUMN supplier_name SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE vendor_bills ADD CONSTRAINT "CK_vendor_bills_supplier_name" CHECK (btrim(supplier_name) <> '')`,
    );
    await queryRunner.query(
      `ALTER TABLE vendor_bills ADD CONSTRAINT "CK_vendor_bills_supplier_tax_id_document" CHECK (
         (supplier_tax_id IS NULL AND supplier_tax_id_type IS NULL AND supplier_tax_id_country IS NULL)
         OR (supplier_tax_id IS NOT NULL AND btrim(supplier_tax_id) <> ''
             AND supplier_tax_id_type IS NOT NULL AND supplier_tax_id_country IS NOT NULL))`,
    );
    await queryRunner.query(
      `ALTER TABLE vendor_bills ADD CONSTRAINT "FK_vendor_bills_supplier_tax_id_document"
         FOREIGN KEY (supplier_tax_id_country, supplier_tax_id_type)
         REFERENCES identity_document_types (country_code, code)`,
    );
    await queryRunner.query(
      `ALTER TABLE vendor_bills ADD CONSTRAINT "CK_vendor_bills_supplier_country"
         CHECK (supplier_country IS NULL OR supplier_country ~ '^[A-Z]{2}$')`,
    );

    // The bill's own number decides which comprobante it is a duplicate of.
    await queryRunner.query(
      `DROP TRIGGER "TR_vendor_bills_fiscal_keys" ON vendor_bills`,
    );
    await queryRunner.query(
      `CREATE OR REPLACE FUNCTION virtex_vendor_bills_fiscal_keys() RETURNS trigger AS $$
       BEGIN
         NEW."supplier_fiscal_key" := NULLIF(upper(regexp_replace(coalesce(NEW."supplier_fiscal_number", ''), '[^0-9A-Za-z]', '', 'g')), '');
         NEW."issuer_tax_key" := NULLIF(upper(regexp_replace(coalesce(NEW."supplier_tax_id", ''), '[^0-9A-Za-z]', '', 'g')), '');
         RETURN NEW;
       END $$ LANGUAGE plpgsql`,
    );
    await queryRunner.query(
      `CREATE TRIGGER "TR_vendor_bills_fiscal_keys" BEFORE INSERT OR UPDATE OF supplier_fiscal_number, supplier_tax_id ON vendor_bills
         FOR EACH ROW EXECUTE FUNCTION virtex_vendor_bills_fiscal_keys()`,
    );

    await queryRunner.query(
      `CREATE OR REPLACE FUNCTION virtex_vendor_bills_supplier_frozen() RETURNS trigger AS $$
       BEGIN
         IF coalesce(current_setting('virtex.fiscal_retention_override', true), '') = 'on' THEN
           RETURN NEW;
         END IF;
         -- Taken again from the supplier's record, for a document the company issues for the purchase
         -- and the authority has not accepted (a reissue after a rejection, a contingency replacement).
         IF NEW.vendor_id = OLD.vendor_id
            AND EXISTS (
              SELECT 1 FROM suppliers s
               WHERE s.id = NEW.vendor_id
                 AND s.name = NEW.supplier_name
                 AND s."taxId" IS NOT DISTINCT FROM NEW.supplier_tax_id
                 AND s.identity_document_type_code IS NOT DISTINCT FROM NEW.supplier_tax_id_type
                 AND s.identity_document_country IS NOT DISTINCT FROM NEW.supplier_tax_id_country
                 AND s.country IS NOT DISTINCT FROM NEW.supplier_country)
            AND EXISTS (SELECT 1 FROM fiscal_submissions f WHERE f.vendor_bill_id = NEW.id)
            AND NOT EXISTS (
              SELECT 1 FROM fiscal_submissions f
               WHERE f.vendor_bill_id = NEW.id AND f.status IN ('ACCEPTED', 'ACCEPTED_WITH_OBSERVATIONS')) THEN
           RETURN NEW;
         END IF;
         IF NEW.vendor_id IS DISTINCT FROM OLD.vendor_id
            OR NEW.supplier_name IS DISTINCT FROM OLD.supplier_name
            OR NEW.supplier_tax_id IS DISTINCT FROM OLD.supplier_tax_id
            OR NEW.supplier_tax_id_type IS DISTINCT FROM OLD.supplier_tax_id_type
            OR NEW.supplier_tax_id_country IS DISTINCT FROM OLD.supplier_tax_id_country
            OR NEW.supplier_country IS DISTINCT FROM OLD.supplier_country THEN
           RAISE EXCEPTION 'El proveedor de la factura de compra % no se puede cambiar fuera del borrador; anúlela y regístrela de nuevo.', OLD.id
             USING ERRCODE = 'check_violation';
         END IF;
         RETURN NEW;
       END $$ LANGUAGE plpgsql`,
    );
    await queryRunner.query(
      `CREATE TRIGGER "TR_vendor_bills_supplier_frozen"
         BEFORE UPDATE OF vendor_id, supplier_name, supplier_tax_id, supplier_tax_id_type, supplier_tax_id_country, supplier_country
         ON vendor_bills
         FOR EACH ROW WHEN (OLD.status <> 'DRAFT')
         EXECUTE FUNCTION virtex_vendor_bills_supplier_frozen()`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TRIGGER "TR_vendor_bills_supplier_frozen" ON vendor_bills`,
    );
    await queryRunner.query(
      `DROP FUNCTION virtex_vendor_bills_supplier_frozen()`,
    );

    await queryRunner.query(
      `DROP TRIGGER "TR_vendor_bills_fiscal_keys" ON vendor_bills`,
    );
    await queryRunner.query(
      `CREATE OR REPLACE FUNCTION virtex_vendor_bills_fiscal_keys() RETURNS trigger AS $$
       BEGIN
         NEW."supplier_fiscal_key" := NULLIF(upper(regexp_replace(coalesce(NEW."supplier_fiscal_number", ''), '[^0-9A-Za-z]', '', 'g')), '');
         IF TG_OP = 'INSERT' OR NEW."vendor_id" IS DISTINCT FROM OLD."vendor_id" THEN
           NEW."issuer_tax_key" := (SELECT s."tax_id_key" FROM "suppliers" s WHERE s."id" = NEW."vendor_id");
         END IF;
         RETURN NEW;
       END $$ LANGUAGE plpgsql`,
    );
    await queryRunner.query(
      `CREATE TRIGGER "TR_vendor_bills_fiscal_keys" BEFORE INSERT OR UPDATE OF supplier_fiscal_number, vendor_id ON vendor_bills
         FOR EACH ROW EXECUTE FUNCTION virtex_vendor_bills_fiscal_keys()`,
    );

    await queryRunner.query(
      `ALTER TABLE vendor_bills DROP CONSTRAINT "CK_vendor_bills_supplier_country"`,
    );
    await queryRunner.query(
      `ALTER TABLE vendor_bills DROP CONSTRAINT "FK_vendor_bills_supplier_tax_id_document"`,
    );
    await queryRunner.query(
      `ALTER TABLE vendor_bills DROP CONSTRAINT "CK_vendor_bills_supplier_tax_id_document"`,
    );
    await queryRunner.query(
      `ALTER TABLE vendor_bills DROP CONSTRAINT "CK_vendor_bills_supplier_name"`,
    );
    await queryRunner.query(
      `ALTER TABLE suppliers DROP CONSTRAINT "CK_suppliers_country"`,
    );
    await queryRunner.query(
      `ALTER TABLE vendor_bills
         DROP COLUMN supplier_country,
         DROP COLUMN supplier_tax_id_country,
         DROP COLUMN supplier_tax_id_type,
         DROP COLUMN supplier_tax_id,
         DROP COLUMN supplier_name`,
    );
  }
}
