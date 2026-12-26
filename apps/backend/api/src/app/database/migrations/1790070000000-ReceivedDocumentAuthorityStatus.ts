import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * What the tax authority says about a document the company received (audit 2026-12-12, H-04).
 *
 * The receptor checks a supplier's e-CF for schema, signature and addressee; none of that proves the
 * DGII accepted it. A document never reported, or rejected, credits no ITBIS, and the company that
 * books it as a purchase declares a 606 the DGII will not match. The answer of «Consulta de estado
 * e-CF» is kept on the row, with when it was asked and what was answered, and a bill is proposed
 * only from an accepted document.
 */
export class ReceivedDocumentAuthorityStatus1790070000000 implements MigrationInterface {
  name = 'ReceivedDocumentAuthorityStatus1790070000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "received_fiscal_documents" ADD COLUMN IF NOT EXISTS "authority_status" varchar(16)`);
    await queryRunner.query(`ALTER TABLE "received_fiscal_documents" ADD COLUMN IF NOT EXISTS "authority_checked_at" timestamptz`);
    await queryRunner.query(`ALTER TABLE "received_fiscal_documents" ADD COLUMN IF NOT EXISTS "authority_response" jsonb`);
    await queryRunner.query(
      `ALTER TABLE "received_fiscal_documents" ADD CONSTRAINT "CHK_received_fiscal_documents_authority_status"
         CHECK ("authority_status" IS NULL OR "authority_status" IN ('ACCEPTED', 'CONDITIONAL', 'REJECTED', 'NOT_FOUND'))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "received_fiscal_documents" DROP CONSTRAINT IF EXISTS "CHK_received_fiscal_documents_authority_status"`);
    await queryRunner.query(`ALTER TABLE "received_fiscal_documents" DROP COLUMN IF EXISTS "authority_response"`);
    await queryRunner.query(`ALTER TABLE "received_fiscal_documents" DROP COLUMN IF EXISTS "authority_checked_at"`);
    await queryRunner.query(`ALTER TABLE "received_fiscal_documents" DROP COLUMN IF EXISTS "authority_status"`);
  }
}
