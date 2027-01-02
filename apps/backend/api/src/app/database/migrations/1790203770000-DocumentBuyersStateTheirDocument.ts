import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * L-8b — an invoice and a till sale name their buyer by a number and the document it is, frozen
 * together, or by neither.
 *
 * `CK_invoices_customer_tax_id_document` (1789005200000) held the type and the country together
 * but accepted a number without either: the shape of "a document drafted before the kind was
 * frozen". The readers carried a fallback for it — the 607 read the number's length (nine digits
 * an RNC, eleven a cédula), the DGII adapter read the live customer and then the number's letters,
 * the returns dataset took the live customer's identifier — so a document was filed with whatever
 * its customer record said when the report ran, and a foreign tax number made of digits went as an
 * RNC. A till sale stored the number alone (`pos_sales.customer_tax_id`), so every POS line of the
 * 607 was judged by its shape.
 *
 * After this migration:
 * - `invoices`: a number is never blank, and it travels with its document and the country that
 *   issued it (`CK_invoices_customer_tax_id_document`), a document the catalogue declares
 *   (`FK_invoices_customer_tax_id_document`);
 * - `pos_sales`: the same, with the columns the till now fills from the catalogue
 *   (`customer_tax_id_type`, `customer_tax_id_country`).
 *
 * Existing rows:
 * - a blank number is no number: NULL;
 * - an invoice whose number is its customer's, recorded without the document, takes the
 *   customer's document (the customer's identifier carries one since L-8a);
 * - any other number without its document — an invoice whose customer no longer holds that number,
 *   a till sale that named a buyer — is refused, naming the rows: which document it was is not
 *   recoverable from the number, and guessing it is the defect this removes.
 *
 * Deployment: a single step; the application that writes the type with the number ships with it.
 * Recovery: `down` restores the previous check on `invoices` and drops the `pos_sales` columns; the
 * documents an invoice took from its customer stay (they are what the customer's identifier is).
 */
export class DocumentBuyersStateTheirDocument1790203770000 implements MigrationInterface {
  name = 'DocumentBuyersStateTheirDocument1790203770000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE invoices SET customer_tax_id = NULL WHERE btrim(customer_tax_id) = ''`,
    );
    await queryRunner.query(
      `UPDATE pos_sales SET customer_tax_id = NULL WHERE btrim(customer_tax_id) = ''`,
    );

    // The customer's own document, where the invoice names the customer by the customer's number.
    await queryRunner.query(
      `UPDATE invoices i
          SET customer_tax_id_type = c.identity_document_type_code,
              customer_tax_id_country = c.identity_document_country
         FROM customers c
        WHERE c.id = i.customer_id
          AND c.organization_id = i.organization_id
          AND i.customer_tax_id IS NOT NULL
          AND i.customer_tax_id_type IS NULL
          AND c.identity_document_type_code IS NOT NULL
          AND c."taxId" = i.customer_tax_id`,
    );

    const untyped: Array<{ row: string }> = await queryRunner.query(
      `SELECT 'invoices ' || id::text AS row FROM invoices
        WHERE customer_tax_id IS NOT NULL AND customer_tax_id_type IS NULL
       UNION ALL
       SELECT 'pos_sales ' || id::text FROM pos_sales WHERE customer_tax_id IS NOT NULL
       ORDER BY 1`,
    );
    if (untyped.length > 0) {
      throw new Error(
        `DocumentBuyersStateTheirDocument: ${untyped.length} document(s) name their buyer by a number without its document; ` +
          `state which document each is (the till's or the invoice's correction names it), then run this again: ` +
          untyped.map((entry) => entry.row).join('; '),
      );
    }

    await queryRunner.query(
      `ALTER TABLE invoices DROP CONSTRAINT "CK_invoices_customer_tax_id_document"`,
    );
    await queryRunner.query(
      `ALTER TABLE invoices ADD CONSTRAINT "CK_invoices_customer_tax_id_document" CHECK (
         (customer_tax_id IS NULL AND customer_tax_id_type IS NULL AND customer_tax_id_country IS NULL)
         OR (customer_tax_id IS NOT NULL AND btrim(customer_tax_id) <> ''
             AND customer_tax_id_type IS NOT NULL AND customer_tax_id_country IS NOT NULL))`,
    );
    await queryRunner.query(
      `ALTER TABLE invoices ADD CONSTRAINT "FK_invoices_customer_tax_id_document"
         FOREIGN KEY (customer_tax_id_country, customer_tax_id_type)
         REFERENCES identity_document_types (country_code, code)`,
    );

    await queryRunner.query(
      `ALTER TABLE pos_sales
         ADD COLUMN customer_tax_id_type varchar(32),
         ADD COLUMN customer_tax_id_country char(2)`,
    );
    await queryRunner.query(
      `ALTER TABLE pos_sales ADD CONSTRAINT "CK_pos_sales_customer_tax_id_document" CHECK (
         (customer_tax_id IS NULL AND customer_tax_id_type IS NULL AND customer_tax_id_country IS NULL)
         OR (customer_tax_id IS NOT NULL AND btrim(customer_tax_id) <> ''
             AND customer_tax_id_type IS NOT NULL AND customer_tax_id_country IS NOT NULL))`,
    );
    await queryRunner.query(
      `ALTER TABLE pos_sales ADD CONSTRAINT "FK_pos_sales_customer_tax_id_document"
         FOREIGN KEY (customer_tax_id_country, customer_tax_id_type)
         REFERENCES identity_document_types (country_code, code)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE pos_sales DROP CONSTRAINT "FK_pos_sales_customer_tax_id_document"`,
    );
    await queryRunner.query(
      `ALTER TABLE pos_sales DROP CONSTRAINT "CK_pos_sales_customer_tax_id_document"`,
    );
    await queryRunner.query(
      `ALTER TABLE pos_sales DROP COLUMN customer_tax_id_country, DROP COLUMN customer_tax_id_type`,
    );

    await queryRunner.query(
      `ALTER TABLE invoices DROP CONSTRAINT "FK_invoices_customer_tax_id_document"`,
    );
    await queryRunner.query(
      `ALTER TABLE invoices DROP CONSTRAINT "CK_invoices_customer_tax_id_document"`,
    );
    await queryRunner.query(
      `ALTER TABLE invoices ADD CONSTRAINT "CK_invoices_customer_tax_id_document" CHECK (
         (customer_tax_id_type IS NULL AND customer_tax_id_country IS NULL)
         OR (customer_tax_id_type IS NOT NULL AND customer_tax_id_country IS NOT NULL AND customer_tax_id IS NOT NULL))`,
    );
  }
}
