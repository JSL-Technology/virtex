import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * API keys (audit 2026-12-18, R-16; ADR-0017).
 *
 * The table is an ordinary tenant table, readable only inside its own company: a key names its
 * company, so looking one up never needs a read across companies. The audit trail gains the key a
 * change was made with, beside the person it was made for.
 */
export class ApiKeys1790134000000 implements MigrationInterface {
  name = 'ApiKeys1790134000000';

  public async up(q: QueryRunner): Promise<void> {
    const TENANT = `(NULLIF(current_setting('app.current_organization', true), ''))::uuid`;

    await q.query(`
      CREATE TABLE "api_keys" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "organization_id" uuid NOT NULL,
        "name" varchar(80) NOT NULL,
        "key_hash" char(64) NOT NULL,
        "hint" varchar(8) NOT NULL,
        "scopes" text[] NOT NULL,
        "created_by_user_id" uuid NOT NULL,
        "expires_at" timestamptz NOT NULL,
        "expiry_notified_at" timestamptz NULL,
        "revoked_at" timestamptz NULL,
        "revoked_by_user_id" uuid NULL,
        "last_used_at" timestamptz NULL,
        "last_used_ip" varchar(64) NULL,
        "rotated_from_id" uuid NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_api_keys" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_api_keys_scopes" CHECK (cardinality("scopes") > 0),
        CONSTRAINT "CHK_api_keys_revoked" CHECK (("revoked_at" IS NULL) = ("revoked_by_user_id" IS NULL)),
        CONSTRAINT "FK_api_keys_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE
      )`);
    await q.query(`CREATE UNIQUE INDEX "UQ_api_keys_hash" ON "api_keys" ("key_hash")`);
    await q.query(`CREATE INDEX "IDX_api_keys_organization" ON "api_keys" ("organization_id", "created_at")`);

    await q.query(`ALTER TABLE "api_keys" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "api_keys" FORCE ROW LEVEL SECURITY`);
    await q.query(`
      CREATE POLICY tenant_isolation ON "api_keys"
        USING ("organization_id" = ${TENANT}) WITH CHECK ("organization_id" = ${TENANT})`);
    // No DELETE: a key is revoked, and the list goes on saying whose it was and when it was last used.
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          REVOKE ALL ON "api_keys" FROM virtex_app;
          GRANT SELECT, INSERT, UPDATE ON "api_keys" TO virtex_app;
        END IF;
      END
      $$;`);

    await q.query(`ALTER TABLE "audit_logs" ADD COLUMN "api_key_id" uuid NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "audit_logs" DROP COLUMN "api_key_id"`);
    await q.query(`DROP TABLE "api_keys"`);
  }
}
