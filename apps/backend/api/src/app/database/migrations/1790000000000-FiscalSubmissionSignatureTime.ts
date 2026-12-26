import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The signing time of an electronic document, as the signed document itself states it.
 *
 * The Dominican representación impresa prints «Fecha de Firma Digital» and puts the same value in
 * the QR's `FechaFirma` (*Informe Técnico e-CF* §18.2.3): it is the `FechaHoraFirma` of the signed
 * e-CF, in its own `dd-MM-aaaa HH:mm:ss`. The printed document used the time the submission was
 * SENT instead, which differs from it by the queue's delay at best, and is absent for a document
 * still in contingency. Kept verbatim, as text, so what is printed is exactly what was signed.
 */
export class FiscalSubmissionSignatureTime1790000000000 implements MigrationInterface {
  name = 'FiscalSubmissionSignatureTime1790000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "fiscal_submissions" ADD COLUMN "signature_time" varchar(32) NULL`);
    // Documents already sealed state it in their own payload.
    await queryRunner.query(
      `UPDATE "fiscal_submissions"
          SET "signature_time" = substring("payload" from '<FechaHoraFirma>([^<]{1,32})</FechaHoraFirma>')
        WHERE "country_code" = 'DO' AND "payload" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "fiscal_submissions" DROP COLUMN "signature_time"`);
  }
}
