import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * L-8b3b — a customer answers what the company's authority has the company state about its buyer,
 * and a document freezes that answer with the rest of the buyer.
 *
 * Some authorities ask the issuer to state, on every document, a fiscal fact about the buyer that is
 * neither the buyer's name nor its document: AFIP's `CondicionIVAReceptorId`, mandatory under
 * RG 5616 — and, with the issuer's condition, what decides whether a responsable inscripto issues
 * an A or a B. Nothing recorded it. The numbering was handed `fiscalAttributes: null` for the buyer
 * and read that as «not registered», so every invoice from one responsable inscripto to another was
 * numbered as a B; the AFIP request carried no condition at all, which AFIP rejects (10245/10246).
 *
 * After this migration:
 * - `customers.fiscal_profile` holds the customer's answers to its company's market's buyer fields
 *   (`MarketIdentity.buyerFiscalFields`), a JSON object of strings (`CK_customers_fiscal_profile`);
 *   which keys and codes are accepted is the market's, checked by the application on every write;
 * - `invoices.customer_fiscal_profile` is that answer frozen with the rest of the buyer, under the
 *   same shape (`CK_invoices_customer_fiscal_profile`): a document re-sent later states what it was
 *   issued with, not what the customer says by then.
 *
 * Existing rows:
 * - the company's «Consumidor final» in Argentina answers condition `5`, Consumidor Final: that is
 *   what the customer an unnamed sale is made to is, and the company is not asked to say it. The
 *   code is written here as the market declared it when this migration was written, not read from
 *   the live market package, so the migration does the same thing whenever it runs;
 * - a draft takes its customer's answer, as drafting would have frozen it;
 * - every other customer answers nothing, and an issued document states nothing: neither can be read
 *   off anything else. An Argentine document to a customer that has not answered is refused at issue,
 *   naming the field, until the customer answers it.
 *
 * Deployment: one step, with the application that asks, freezes and sends the answer.
 * Recovery: `down` drops both constraints and both columns; nothing else was rewritten.
 */
export class BuyersStateTheirFiscalData1790203800000 implements MigrationInterface {
  name = 'BuyersStateTheirFiscalData1790203800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE customers ADD COLUMN fiscal_profile jsonb NOT NULL DEFAULT '{}'::jsonb`,
    );
    await queryRunner.query(
      `ALTER TABLE invoices ADD COLUMN customer_fiscal_profile jsonb NOT NULL DEFAULT '{}'::jsonb`,
    );

    await queryRunner.query(
      `UPDATE customers c SET fiscal_profile = '{"condicionIva": "5"}'::jsonb
         FROM organizations o
        WHERE o.id = c.organization_id AND o.country = 'AR' AND c.is_final_consumer`,
    );
    await queryRunner.query(
      `UPDATE invoices i SET customer_fiscal_profile = c.fiscal_profile
         FROM customers c
        WHERE c.id = i.customer_id AND c.organization_id = i.organization_id
          AND i.status = 'Draft' AND c.fiscal_profile <> '{}'::jsonb`,
    );
    // The backfill queued the deferred checks of the rows it touched (the invoice's customer is a
    // deferred foreign key); they run now, so the tables can be altered in this transaction.
    await queryRunner.query(`SET CONSTRAINTS ALL IMMEDIATE`);

    await queryRunner.query(
      `ALTER TABLE customers ADD CONSTRAINT "CK_customers_fiscal_profile" CHECK (
         jsonb_typeof(fiscal_profile) = 'object'
         AND NOT jsonb_path_exists(fiscal_profile, '$.* ? (@.type() != "string")'))`,
    );
    await queryRunner.query(
      `ALTER TABLE invoices ADD CONSTRAINT "CK_invoices_customer_fiscal_profile" CHECK (
         jsonb_typeof(customer_fiscal_profile) = 'object'
         AND NOT jsonb_path_exists(customer_fiscal_profile, '$.* ? (@.type() != "string")'))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE invoices DROP CONSTRAINT "CK_invoices_customer_fiscal_profile"`,
    );
    await queryRunner.query(
      `ALTER TABLE customers DROP CONSTRAINT "CK_customers_fiscal_profile"`,
    );
    await queryRunner.query(
      `ALTER TABLE invoices DROP COLUMN customer_fiscal_profile`,
    );
    await queryRunner.query(`ALTER TABLE customers DROP COLUMN fiscal_profile`);
  }
}
