import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Who signed a received document, and whether that signer is known to speak for the party the
 * document names (PR #199 review; audit 2026-12-12, H-02).
 *
 * A certificate issued to a natural person proves who the person is, not that the person
 * represents the RNC: the DGII registers representatives in its Oficina Virtual, and nothing in
 * the certificate says so. Such documents are still received — rejecting them would refuse the
 * legitimate traffic of every company that signs with its representative's certificate — but a
 * commercial verdict signed that way is kept as UNVERIFIED (`signer_verified = false`): it is not
 * the buyer's verdict, and it does not occupy the place of one. The unique index counts only
 * verified verdicts, so the buyer's own verdict is still kept when it arrives after a stranger's.
 * A fiscal document keeps its single place whoever signed it; before it becomes a purchase the
 * authority is asked about it (H-04).
 */
export class ReceivedDocumentSigner1790090000000 implements MigrationInterface {
  name = 'ReceivedDocumentSigner1790090000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "received_fiscal_documents" ADD COLUMN IF NOT EXISTS "signer_tax_id" varchar(20)`);
    await queryRunner.query(
      `ALTER TABLE "received_fiscal_documents" ADD COLUMN IF NOT EXISTS "signer_verified" boolean NOT NULL DEFAULT true`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_received_fiscal_documents_document"`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_received_fiscal_documents_document"
         ON "received_fiscal_documents" ("organization_id", "kind", "issuer_tax_id", "document_number")
         WHERE "status" <> 'NOT_RECEIVED' AND ("signer_verified" OR "kind" = 'FISCAL_DOCUMENT')`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // The unverified verdicts cannot coexist with the old index. Dropping them is a deliberate
    // rollback, so it states its exemption from the fiscal-retention guard.
    await queryRunner.query(`SET LOCAL virtex.fiscal_retention_override = 'on'`);
    await queryRunner.query(`DELETE FROM "received_fiscal_documents" WHERE NOT "signer_verified" AND "kind" = 'COMMERCIAL_APPROVAL'`);
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_received_fiscal_documents_document"`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_received_fiscal_documents_document"
         ON "received_fiscal_documents" ("organization_id", "kind", "issuer_tax_id", "document_number")
         WHERE "status" <> 'NOT_RECEIVED'`,
    );
    await queryRunner.query(`ALTER TABLE "received_fiscal_documents" DROP COLUMN IF EXISTS "signer_verified"`);
    await queryRunner.query(`ALTER TABLE "received_fiscal_documents" DROP COLUMN IF EXISTS "signer_tax_id"`);
  }
}
