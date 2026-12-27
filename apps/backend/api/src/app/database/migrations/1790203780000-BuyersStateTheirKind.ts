import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * L-8b2 — a customer says whether it is a company or a natural person, and an invoice freezes, with
 * the buyer's document, everything about the buyer that a fiscal document states.
 *
 * Whether a buyer is a juridical or a natural person is a fact several authorities read on the
 * document itself — the DIAN's `AdditionalAccountID`, for one — and nothing recorded it. The
 * builders worked it out: the DIAN builder called every NIT a company's (`'31'` → `'1'`), although
 * Colombia issues NITs to natural persons too, and every withholding agent a company, although a
 * natural person can be designated one. The withholding classification (`taxpayer_type`) answered
 * the question only for some of its values, and accepted any string.
 *
 * The fiscal builders also read the buyer's address from the live customer: an issued document
 * re-sent after a contingency named the customer as it was the day it was re-sent, not the day it
 * was issued. `invoices` froze the name, the street and the document, not the city, the state or
 * the postal code that the NF-e and the CFDI carry.
 *
 * After this migration:
 * - `customers.taxpayer_type` holds a value `TaxpayerType` declares (`CK_customers_taxpayer_type`);
 * - `customers.taxpayer_kind` is `company` or `individual`, stated whenever there is a number
 *   (`CK_customers_taxpayer_kind`) and never contradicting the classification: an `INDIVIDUAL` is a
 *   natural person, a `COMPANY` or a `GOVERNMENT` a juridical one (`CK_customers_taxpayer_kind_type`);
 * - a document issued to one kind only says the kind of who holds it: a Dominican RNC is a
 *   company's, a passport a person's. `virtex_party_kind_serves_document` states it when the writer
 *   did not and refuses a contradiction, reading the catalogue's `applies_to`; a document issued to
 *   both (a NIT, a RUC, a foreign tax number) leaves the question to the writer, who must answer it;
 * - `invoices.customer_taxpayer_kind`, `customer_city`, `customer_state_or_province` and
 *   `customer_postal_code` are frozen with the rest of the buyer, under the same rules.
 *
 * Existing rows: the kind is the document's when it serves one kind, otherwise the classification's
 * when it states one; a customer or an invoice with a number and neither is refused, naming the
 * rows, because which kind of person it is cannot be read off a number. The invoices take the city,
 * the state and the postal code their customer has: the only record of them there is.
 *
 * Deployment: one step, with the application that states and freezes the kind.
 * Recovery: `down` drops the trigger, the function, the constraints and the four invoice columns
 * and the customer's kind; nothing else was rewritten.
 */
export class BuyersStateTheirKind1790203780000 implements MigrationInterface {
  name = 'BuyersStateTheirKind1790203780000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const unknownTypes: Array<{ row: string }> = await queryRunner.query(
      `SELECT 'customers ' || id::text || ' (' || taxpayer_type || ')' AS row FROM customers
        WHERE taxpayer_type IS NOT NULL
          AND taxpayer_type NOT IN ('INDIVIDUAL', 'COMPANY', 'WITHHOLDING_AGENT', 'GOVERNMENT', 'FOREIGN')
        ORDER BY 1`,
    );
    if (unknownTypes.length > 0) {
      throw new Error(
        `BuyersStateTheirKind: ${unknownTypes.length} customer(s) carry a taxpayer type the product does not declare: ` +
          unknownTypes.map((entry) => entry.row).join('; '),
      );
    }
    await queryRunner.query(
      `ALTER TABLE customers ADD CONSTRAINT "CK_customers_taxpayer_type" CHECK (
         taxpayer_type IS NULL OR taxpayer_type IN ('INDIVIDUAL', 'COMPANY', 'WITHHOLDING_AGENT', 'GOVERNMENT', 'FOREIGN'))`,
    );

    await queryRunner.query(
      `ALTER TABLE customers ADD COLUMN taxpayer_kind varchar(16)`,
    );
    await queryRunner.query(
      `ALTER TABLE invoices
         ADD COLUMN customer_taxpayer_kind varchar(16),
         ADD COLUMN customer_city varchar,
         ADD COLUMN customer_state_or_province varchar,
         ADD COLUMN customer_postal_code varchar`,
    );

    // The document's kind, where the document serves one.
    await queryRunner.query(
      `UPDATE customers c SET taxpayer_kind = d.applies_to
         FROM identity_document_types d
        WHERE d.country_code = c.identity_document_country
          AND d.code = c.identity_document_type_code
          AND d.applies_to IN ('company', 'individual')`,
    );
    // The classification's, where it states one.
    await queryRunner.query(
      `UPDATE customers SET taxpayer_kind = CASE taxpayer_type WHEN 'INDIVIDUAL' THEN 'individual' ELSE 'company' END
        WHERE taxpayer_kind IS NULL AND taxpayer_type IN ('INDIVIDUAL', 'COMPANY', 'GOVERNMENT')`,
    );

    await queryRunner.query(
      `UPDATE invoices i SET customer_taxpayer_kind = d.applies_to
         FROM identity_document_types d
        WHERE d.country_code = i.customer_tax_id_country
          AND d.code = i.customer_tax_id_type
          AND d.applies_to IN ('company', 'individual')`,
    );
    await queryRunner.query(
      `UPDATE invoices i
          SET customer_taxpayer_kind = COALESCE(i.customer_taxpayer_kind, c.taxpayer_kind),
              customer_city = c.city,
              customer_state_or_province = c."stateOrProvince",
              customer_postal_code = c."postalCode"
         FROM customers c
        WHERE c.id = i.customer_id AND c.organization_id = i.organization_id`,
    );

    // The backfill queued the deferred checks of the rows it touched (the invoice's customer is a
    // deferred foreign key); they run now, so the tables can be altered in this transaction.
    await queryRunner.query(`SET CONSTRAINTS ALL IMMEDIATE`);

    const unknownKinds: Array<{ row: string }> = await queryRunner.query(
      `SELECT 'customers ' || id::text AS row FROM customers WHERE "taxId" IS NOT NULL AND taxpayer_kind IS NULL
       UNION ALL
       SELECT 'customers ' || id::text || ' (' || taxpayer_type || ' holding a ' || taxpayer_kind || '''s document)'
         FROM customers
        WHERE (taxpayer_type = 'INDIVIDUAL' AND taxpayer_kind <> 'individual')
           OR (taxpayer_type IN ('COMPANY', 'GOVERNMENT') AND taxpayer_kind <> 'company')
       UNION ALL
       SELECT 'invoices ' || id::text FROM invoices WHERE customer_tax_id IS NOT NULL AND customer_taxpayer_kind IS NULL
       ORDER BY 1`,
    );
    if (unknownKinds.length > 0) {
      throw new Error(
        `BuyersStateTheirKind: ${unknownKinds.length} record(s) name a party by a number without saying whether it is a company ` +
          `or a natural person, or say it against its classification; state it on each, then run this again: ` +
          unknownKinds.map((entry) => entry.row).join('; '),
      );
    }

    await queryRunner.query(
      `ALTER TABLE customers ADD CONSTRAINT "CK_customers_taxpayer_kind" CHECK (
         (taxpayer_kind IS NULL OR taxpayer_kind IN ('company', 'individual'))
         AND ("taxId" IS NULL OR taxpayer_kind IS NOT NULL))`,
    );
    await queryRunner.query(
      `ALTER TABLE customers ADD CONSTRAINT "CK_customers_taxpayer_kind_type" CHECK (
         (COALESCE(taxpayer_type, '') <> 'INDIVIDUAL' OR COALESCE(taxpayer_kind, '') = 'individual')
         AND (COALESCE(taxpayer_type, '') NOT IN ('COMPANY', 'GOVERNMENT') OR COALESCE(taxpayer_kind, '') = 'company'))`,
    );
    await queryRunner.query(
      `ALTER TABLE invoices ADD CONSTRAINT "CK_invoices_customer_taxpayer_kind" CHECK (
         (customer_taxpayer_kind IS NULL OR customer_taxpayer_kind IN ('company', 'individual'))
         AND (customer_tax_id IS NULL OR customer_taxpayer_kind IS NOT NULL))`,
    );

    // A document issued to one kind of party says which kind holds it. Arguments: the columns of
    // the document's code, its country and the party's kind, so one rule serves every table.
    await queryRunner.query(`
      CREATE FUNCTION virtex_party_kind_serves_document() RETURNS trigger
      LANGUAGE plpgsql AS $$
      DECLARE
        v_row jsonb := to_jsonb(NEW);
        v_code text := v_row ->> TG_ARGV[0];
        v_country text := v_row ->> TG_ARGV[1];
        v_kind text := v_row ->> TG_ARGV[2];
        v_serves text;
      BEGIN
        IF v_code IS NULL THEN
          RETURN NEW;
        END IF;
        SELECT d.applies_to INTO v_serves
          FROM identity_document_types d
         WHERE d.country_code = v_country AND d.code = v_code;
        -- A document the catalogue does not declare is the foreign key's to refuse; one issued to
        -- both kinds leaves the kind to the writer.
        IF v_serves IS NULL OR v_serves NOT IN ('company', 'individual') THEN
          RETURN NEW;
        END IF;
        IF v_kind IS NULL THEN
          RETURN jsonb_populate_record(NEW, jsonb_build_object(TG_ARGV[2], v_serves));
        END IF;
        IF v_kind <> v_serves THEN
          RAISE EXCEPTION '%: the % % is issued to a % party, not to a % one', TG_TABLE_NAME, v_country, v_code, v_serves, v_kind
            USING ERRCODE = 'check_violation', CONSTRAINT = TG_ARGV[3];
        END IF;
        RETURN NEW;
      END
      $$`);
    await queryRunner.query(`
      CREATE TRIGGER "TRG_customers_taxpayer_kind_document"
        BEFORE INSERT OR UPDATE OF identity_document_type_code, identity_document_country, taxpayer_kind ON customers
        FOR EACH ROW EXECUTE FUNCTION virtex_party_kind_serves_document(
          'identity_document_type_code', 'identity_document_country', 'taxpayer_kind', 'CK_customers_taxpayer_kind')`);
    await queryRunner.query(`
      CREATE TRIGGER "TRG_invoices_customer_taxpayer_kind_document"
        BEFORE INSERT OR UPDATE OF customer_tax_id_type, customer_tax_id_country, customer_taxpayer_kind ON invoices
        FOR EACH ROW EXECUTE FUNCTION virtex_party_kind_serves_document(
          'customer_tax_id_type', 'customer_tax_id_country', 'customer_taxpayer_kind', 'CK_invoices_customer_taxpayer_kind')`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TRIGGER "TRG_invoices_customer_taxpayer_kind_document" ON invoices`,
    );
    await queryRunner.query(
      `DROP TRIGGER "TRG_customers_taxpayer_kind_document" ON customers`,
    );
    await queryRunner.query(
      `DROP FUNCTION virtex_party_kind_serves_document()`,
    );
    await queryRunner.query(
      `ALTER TABLE invoices DROP CONSTRAINT "CK_invoices_customer_taxpayer_kind"`,
    );
    await queryRunner.query(
      `ALTER TABLE invoices
         DROP COLUMN customer_postal_code,
         DROP COLUMN customer_state_or_province,
         DROP COLUMN customer_city,
         DROP COLUMN customer_taxpayer_kind`,
    );
    await queryRunner.query(
      `ALTER TABLE customers DROP CONSTRAINT "CK_customers_taxpayer_kind_type"`,
    );
    await queryRunner.query(
      `ALTER TABLE customers DROP CONSTRAINT "CK_customers_taxpayer_kind"`,
    );
    await queryRunner.query(`ALTER TABLE customers DROP COLUMN taxpayer_kind`);
    await queryRunner.query(
      `ALTER TABLE customers DROP CONSTRAINT "CK_customers_taxpayer_type"`,
    );
  }
}
