import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The till issues electronic documents without the server (R-05).
 *
 * An issuer without connectivity generates its electronic documents, keeps them, and sends them
 * when it recovers it (DO: Decreto 587-24, art. 40.1; *Instructivo de Contingencia de FE*, 72
 * hours). For a till to do that it needs the company's signature and electronic numbers of its own,
 * and neither may be handed to any device that asks:
 *
 *  - `pos_offline_policies`: what the company decided. Off until it turns it on; how long a till may
 *    sign without reaching the server, and how many numbers of each kind it keeps.
 *  - `pos_signing_devices`: the devices it authorised, by the public key each one made for itself.
 *    One per terminal: authorising another revokes the one before.
 *  - `pos_signing_leases`: every time the signing key was delivered, sealed, to one of them: to whom,
 *    until when, under which certificate, and the company's data the documents would carry. What the
 *    server rebuilds a document from when the till sends it, and the record of where the key went.
 *  - `pos_offline_numbers.device_id`: an electronic number belongs to the device that may sign it,
 *    not to whichever one uses the terminal's name next. `retired_at`: the device was given up for
 *    lost and its number will never be issued.
 *  - `fiscal_reusable_numbers.void_only`: such a number may only be declared void. It may be on a
 *    document the lost device signed and nobody has seen, so no other document takes it.
 */
export class PosOfflineSigning1790133300000 implements MigrationInterface {
  name = 'PosOfflineSigning1790133300000';

  private static readonly TABLES = ['pos_offline_policies', 'pos_signing_devices', 'pos_signing_leases'] as const;

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "pos_offline_policies" (
        "organization_id" uuid NOT NULL,
        "signing_enabled" boolean NOT NULL DEFAULT false,
        "lease_hours" smallint NOT NULL DEFAULT 72,
        "consumer_reserve" smallint NOT NULL DEFAULT 100,
        "taxpayer_reserve" smallint NOT NULL DEFAULT 20,
        "paper_reserve" smallint NOT NULL DEFAULT 20,
        "updated_by" uuid NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_pos_offline_policies" PRIMARY KEY ("organization_id"),
        CONSTRAINT "CHK_pos_offline_policies_lease" CHECK ("lease_hours" BETWEEN 1 AND 168),
        CONSTRAINT "CHK_pos_offline_policies_reserves" CHECK (
          "consumer_reserve" BETWEEN 0 AND 1000 AND "taxpayer_reserve" BETWEEN 0 AND 500 AND "paper_reserve" BETWEEN 0 AND 500
        ),
        CONSTRAINT "FK_pos_offline_policies_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE
      )
    `);
    await q.query(`
      CREATE TABLE "pos_signing_devices" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL,
        "terminal_id" varchar(120) NOT NULL,
        "branch_id" uuid NULL,
        "label" varchar(120) NULL,
        "public_key" text NOT NULL,
        "key_fingerprint" char(64) NOT NULL,
        "status" varchar(10) NOT NULL DEFAULT 'PENDING',
        "requested_by" uuid NULL,
        "requested_at" timestamptz NOT NULL DEFAULT now(),
        "authorized_by" uuid NULL,
        "authorized_at" timestamptz NULL,
        "revoked_by" uuid NULL,
        "revoked_at" timestamptz NULL,
        "revoke_reason" varchar(255) NULL,
        CONSTRAINT "PK_pos_signing_devices" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_pos_signing_devices_status" CHECK ("status" IN ('PENDING', 'AUTHORIZED', 'REVOKED')),
        CONSTRAINT "CHK_pos_signing_devices_authorized" CHECK ("status" <> 'AUTHORIZED' OR "authorized_at" IS NOT NULL),
        CONSTRAINT "CHK_pos_signing_devices_revoked" CHECK (("status" = 'REVOKED') = ("revoked_at" IS NOT NULL)),
        CONSTRAINT "FK_pos_signing_devices_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_pos_signing_devices_branch" FOREIGN KEY ("branch_id")
          REFERENCES "branches"("id") ON DELETE NO ACTION
      )
    `);
    await q.query(
      `CREATE UNIQUE INDEX "UQ_pos_signing_devices_key" ON "pos_signing_devices" ("organization_id", "key_fingerprint")`,
    );
    for (const status of ['AUTHORIZED', 'PENDING']) {
      await q.query(
        `CREATE UNIQUE INDEX "UQ_pos_signing_devices_${status.toLowerCase()}"
           ON "pos_signing_devices" ("organization_id", "terminal_id") WHERE "status" = '${status}'`,
      );
    }
    await q.query(`
      CREATE TABLE "pos_signing_leases" (
        "id" uuid NOT NULL,
        "organization_id" uuid NOT NULL,
        "device_id" uuid NOT NULL,
        "format" varchar(32) NOT NULL,
        "certificate_thumbprint" char(64) NOT NULL,
        "issuer" jsonb NOT NULL,
        "issued_to" uuid NULL,
        "issued_at" timestamptz NOT NULL,
        "expires_at" timestamptz NOT NULL,
        CONSTRAINT "PK_pos_signing_leases" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_pos_signing_leases_period" CHECK ("expires_at" > "issued_at"),
        CONSTRAINT "FK_pos_signing_leases_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_pos_signing_leases_device" FOREIGN KEY ("device_id")
          REFERENCES "pos_signing_devices"("id") ON DELETE CASCADE
      )
    `);
    await q.query(
      `CREATE INDEX "IDX_pos_signing_leases_device" ON "pos_signing_leases" ("organization_id", "device_id", "expires_at")`,
    );
    for (const table of PosOfflineSigning1790133300000.TABLES) await this.isolate(q, table);

    await q.query(`
      ALTER TABLE "pos_offline_numbers"
        ADD COLUMN "device_id" uuid NULL,
        ADD COLUMN "retired_at" timestamptz NULL,
        ADD CONSTRAINT "CHK_pos_offline_numbers_retired" CHECK ("retired_at" IS NULL OR "pos_sale_id" IS NULL),
        ADD CONSTRAINT "FK_pos_offline_numbers_device" FOREIGN KEY ("device_id")
          REFERENCES "pos_signing_devices"("id") ON DELETE NO ACTION
    `);
    await q.query(`DROP INDEX "IDX_pos_offline_numbers_free"`);
    await q.query(
      `CREATE INDEX "IDX_pos_offline_numbers_free" ON "pos_offline_numbers" ("organization_id", "terminal_id", "fiscal_document_type")
        WHERE "pos_sale_id" IS NULL AND "retired_at" IS NULL`,
    );
    await q.query(
      `CREATE INDEX "IDX_pos_offline_numbers_device" ON "pos_offline_numbers" ("device_id") WHERE "device_id" IS NOT NULL`,
    );

    await q.query(`ALTER TABLE "fiscal_reusable_numbers" ADD COLUMN "void_only" boolean NOT NULL DEFAULT false`);
    await q.query(`
      COMMENT ON COLUMN "fiscal_reusable_numbers"."void_only" IS
        'The number may be on a document nobody has received (a lost till): it may be declared void, never issued.'
    `);
    // The same-tenant guard on the new foreign keys (migration SameTenantReferences).
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    // Reverted, a number that may only be declared void would be handed to the next document.
    const [kept]: Array<{ n: number }> = await q.query(
      `SELECT count(*)::int AS n FROM "fiscal_reusable_numbers" WHERE "void_only" AND "voided_at" IS NULL`,
    );
    if (kept.n > 0) {
      throw new Error(`PosOfflineSigning: ${kept.n} number(s) of lost devices wait to be declared void; reverting would issue them. Not reverted.`);
    }
    await q.query(`ALTER TABLE "fiscal_reusable_numbers" DROP COLUMN "void_only"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_pos_offline_numbers_device"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_pos_offline_numbers_free"`);
    await q.query(`
      ALTER TABLE "pos_offline_numbers"
        DROP CONSTRAINT "FK_pos_offline_numbers_device",
        DROP CONSTRAINT "CHK_pos_offline_numbers_retired",
        DROP COLUMN "retired_at",
        DROP COLUMN "device_id"
    `);
    await q.query(
      `CREATE INDEX "IDX_pos_offline_numbers_free" ON "pos_offline_numbers" ("organization_id", "terminal_id") WHERE "pos_sale_id" IS NULL`,
    );
    for (const table of [...PosOfflineSigning1790133300000.TABLES].reverse()) await q.query(`DROP TABLE "${table}"`);
  }

  private async isolate(q: QueryRunner, table: string): Promise<void> {
    const TENANT = `(NULLIF(current_setting('app.current_organization', true), ''))::uuid`;
    await q.query(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
    await q.query(`
      CREATE POLICY tenant_isolation ON "${table}"
        USING ("organization_id" = ${TENANT}) WITH CHECK ("organization_id" = ${TENANT})
    `);
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "${table}" TO virtex_app;
        END IF;
      END
      $$;
    `);
  }
}
