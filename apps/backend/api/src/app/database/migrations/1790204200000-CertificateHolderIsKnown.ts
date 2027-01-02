import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A signing certificate is stored with who it was issued to, always (L-16).
 *
 * `signing_certificates.holder_tax_id` and `holder_kind` were nullable, documented as «Null for
 * certificates loaded before this was checked» (`DualFiscalEmission1789009900000` added them
 * beside rows that had none). Every upload since records them (`SigningCertificateService.upload`,
 * from `assessCertificate`, whose answer always has both), so the null was a state no code writes,
 * and each reader decided alone what it meant:
 *
 *   - `assertStoredCertificateUsable` skipped the check that the certificate still belongs to the
 *     company (`cert.holderTaxId &&`), so a certificate without a holder signed for any identifier;
 *   - the certificate's view showed no holder and no label;
 *   - the SII's adapter refused to send, for want of the `RutEnvia` (F-48).
 *
 * Now both columns are NOT NULL, the identifier is never blank, and the kind is one of the two.
 *
 * ## The data
 *
 * A row without its holder cannot be completed here: the holder is read from the certificate, which
 * is stored encrypted under a key this migration does not hold, and a migration does not run the
 * application's parser. So the migration STOPS, changing nothing (it runs in a transaction of its
 * own), naming each such certificate. The recovery is the company's: load the certificate again
 * (Configuración › Fiscal), which records its holder and retires the old row; or retire it.
 *
 * ## Recovery
 *
 * `down` lets the columns be null again and restores the previous check. The values stay.
 */
export class CertificateHolderIsKnown1790204200000 implements MigrationInterface {
  name = 'CertificateHolderIsKnown1790204200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const unknown: Array<{
      id: string;
      organization_id: string;
      regime: string;
    }> = await queryRunner.query(
      `SELECT id, organization_id, regime FROM "signing_certificates"
        WHERE "holder_tax_id" IS NULL OR btrim("holder_tax_id") = '' OR "holder_kind" IS NULL
        ORDER BY organization_id, id`,
    );
    if (unknown.length > 0) {
      throw new Error(
        `CertificateHolderIsKnown: ${unknown.length} signing certificate(s) do not say who they were issued to. ` +
          `Load each again in the company's fiscal settings (it records the holder) or retire it, then run this again: ` +
          unknown
            .map(
              (row) =>
                `${row.id} (${row.regime}, company ${row.organization_id})`,
            )
            .join(', '),
      );
    }

    await queryRunner.query(
      `ALTER TABLE "signing_certificates"
         ALTER COLUMN "holder_tax_id" SET NOT NULL,
         ALTER COLUMN "holder_kind" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "signing_certificates" DROP CONSTRAINT "CK_signing_certificates_holder_kind"`,
    );
    await queryRunner.query(
      `ALTER TABLE "signing_certificates" ADD CONSTRAINT "CK_signing_certificates_holder_kind"
         CHECK ("holder_kind" IN ('company', 'person'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "signing_certificates" ADD CONSTRAINT "CK_signing_certificates_holder_tax_id"
         CHECK (btrim("holder_tax_id") <> '')`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "signing_certificates" DROP CONSTRAINT "CK_signing_certificates_holder_tax_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "signing_certificates" DROP CONSTRAINT "CK_signing_certificates_holder_kind"`,
    );
    await queryRunner.query(
      `ALTER TABLE "signing_certificates" ADD CONSTRAINT "CK_signing_certificates_holder_kind"
         CHECK ("holder_kind" IS NULL OR "holder_kind" IN ('company', 'person'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "signing_certificates"
         ALTER COLUMN "holder_kind" DROP NOT NULL,
         ALTER COLUMN "holder_tax_id" DROP NOT NULL`,
    );
  }
}
