import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Manageable passkeys: a label, the authenticator model, sync/backup state and last use.
 *
 * A credential that can sign in on its own, listed only as an opaque row, is one its owner cannot
 * reason about — which to keep, which to revoke after losing a device. These columns carry the
 * metadata WebAuthn L3 already returns (`aaguid`, `credentialDeviceType`, `credentialBackedUp`) so
 * the account-security screen can show each passkey with a name, when it was added, whether it is a
 * synced passkey, and when it was last used. Existing rows backfill to sensible defaults.
 */
export class PasskeyMetadata1789300000000 implements MigrationInterface {
  name = 'PasskeyMetadata1789300000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "passkeys" ADD COLUMN IF NOT EXISTS "name" varchar(100)`);
    await q.query(`ALTER TABLE "passkeys" ADD COLUMN IF NOT EXISTS "aaguid" varchar(36)`);
    await q.query(`ALTER TABLE "passkeys" ADD COLUMN IF NOT EXISTS "deviceType" varchar(20)`);
    await q.query(`ALTER TABLE "passkeys" ADD COLUMN IF NOT EXISTS "backedUp" boolean NOT NULL DEFAULT false`);
    await q.query(`ALTER TABLE "passkeys" ADD COLUMN IF NOT EXISTS "lastUsedAt" TIMESTAMP WITH TIME ZONE`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "passkeys" DROP COLUMN IF EXISTS "lastUsedAt"`);
    await q.query(`ALTER TABLE "passkeys" DROP COLUMN IF EXISTS "backedUp"`);
    await q.query(`ALTER TABLE "passkeys" DROP COLUMN IF EXISTS "deviceType"`);
    await q.query(`ALTER TABLE "passkeys" DROP COLUMN IF EXISTS "aaguid"`);
    await q.query(`ALTER TABLE "passkeys" DROP COLUMN IF EXISTS "name"`);
  }
}
