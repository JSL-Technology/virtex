import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Which key of the signing keyring sealed each stored certificate and range secret (audit
 * 2026-12-13, A-06).
 *
 * The vault now writes `v3:<keyId>:…` envelopes and the rotation re-seals every record whose key is
 * not the active one. The column mirrors the id the envelope carries so the rotation, and an
 * operator asking whether a retired key can go, find those records without opening each one.
 *
 * A record sealed before the keyring (`v2:…`) names no key: it stays null, which the rotation reads
 * as "not on the active key" and re-seals. One already in `v3` takes the id from its envelope.
 */
export class SigningKeyringKeyIds1790131000000 implements MigrationInterface {
  name = 'SigningKeyringKeyIds1790131000000';

  public async up(q: QueryRunner): Promise<void> {
    for (const [table, column] of [
      ['signing_certificates', 'encrypted_pfx'],
      ['fiscal_document_ranges', 'encrypted_secret'],
    ] as const) {
      await q.query(`ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "encryption_key_id" varchar(40) NULL`);
      await q.query(
        `UPDATE "${table}" SET "encryption_key_id" = split_part("${column}", ':', 2)
          WHERE "encryption_key_id" IS NULL AND split_part("${column}", ':', 1) = 'v3'`,
      );
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fiscal_document_ranges" DROP COLUMN IF EXISTS "encryption_key_id"`);
    await q.query(`ALTER TABLE "signing_certificates" DROP COLUMN IF EXISTS "encryption_key_id"`);
  }
}
