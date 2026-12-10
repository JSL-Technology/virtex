import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The kinds of `received_fiscal_documents` in the product's own words, not one market's.
 *
 * The table serves every market's electronic receptor, so its kinds name what arrived — a
 * supplier's fiscal document, or a customer's commercial approval of one of the company's — and
 * the Dominican names (`ECF`, `ACECF`) stay in the DGII driver that maps them
 * (`verify:country-neutrality`; docs/ARQUITECTURA_MERCADOS.md).
 */
export class ReceivedFiscalDocumentKindNeutral1790020000000 implements MigrationInterface {
  name = 'ReceivedFiscalDocumentKindNeutral1790020000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "received_fiscal_documents" DROP CONSTRAINT "CHK_received_fiscal_documents_kind"`);
    await queryRunner.query(`ALTER TABLE "received_fiscal_documents" ALTER COLUMN "kind" TYPE varchar(24)`);
    await queryRunner.query(
      `UPDATE "received_fiscal_documents"
          SET "kind" = CASE "kind" WHEN 'ECF' THEN 'FISCAL_DOCUMENT' WHEN 'ACECF' THEN 'COMMERCIAL_APPROVAL' ELSE "kind" END`,
    );
    await queryRunner.query(
      `ALTER TABLE "received_fiscal_documents"
         ADD CONSTRAINT "CHK_received_fiscal_documents_kind" CHECK ("kind" IN ('FISCAL_DOCUMENT', 'COMMERCIAL_APPROVAL'))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "received_fiscal_documents" DROP CONSTRAINT "CHK_received_fiscal_documents_kind"`);
    await queryRunner.query(
      `UPDATE "received_fiscal_documents"
          SET "kind" = CASE "kind" WHEN 'FISCAL_DOCUMENT' THEN 'ECF' WHEN 'COMMERCIAL_APPROVAL' THEN 'ACECF' ELSE "kind" END`,
    );
    await queryRunner.query(`ALTER TABLE "received_fiscal_documents" ALTER COLUMN "kind" TYPE varchar(8)`);
    await queryRunner.query(
      `ALTER TABLE "received_fiscal_documents" ADD CONSTRAINT "CHK_received_fiscal_documents_kind" CHECK ("kind" IN ('ECF', 'ACECF'))`,
    );
  }
}
