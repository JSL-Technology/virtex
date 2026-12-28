import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * How each person has arranged their screens, per company, kept on the server.
 *
 * The board of business indicators was saved in the browser: whoever arranged it in the office found
 * the default one at home, and two people sharing a computer shared a board (auditoría V-17).
 *
 * One table for every preference of this kind, keyed by a name the code declares
 * (`USER_PREFERENCE_KEYS`), instead of one table per screen. Same guarantees as `user_workspaces`:
 * a revision, so two open windows do not undo each other in silence, and the tenant policy.
 */
export class UserPreferences1790220000000 implements MigrationInterface {
  name = 'UserPreferences1790220000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "user_preferences" (
        "user_id"         uuid NOT NULL,
        "organization_id" uuid NOT NULL,
        "key"             character varying(60) NOT NULL,
        "schema_version"  integer NOT NULL,
        "revision"        integer NOT NULL DEFAULT 1,
        "payload"         jsonb NOT NULL,
        "updated_at"      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_user_preferences" PRIMARY KEY ("user_id", "organization_id", "key"),
        CONSTRAINT "CHK_user_preferences_size" CHECK (pg_column_size("payload") <= 65536),
        CONSTRAINT "FK_user_preferences_user"
          FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_user_preferences_organization"
          FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE
      )
    `);

    const tenant = `NULLIF(current_setting('app.current_organization', true), '')::uuid`;
    await q.query(`ALTER TABLE "user_preferences" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "user_preferences" FORCE ROW LEVEL SECURITY`);
    await q.query(`DROP POLICY IF EXISTS tenant_isolation ON "user_preferences"`);
    await q.query(`
      CREATE POLICY tenant_isolation ON "user_preferences"
        USING ("organization_id" = ${tenant}) WITH CHECK ("organization_id" = ${tenant})
    `);
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "user_preferences" TO virtex_app;
        END IF;
      END
      $$;
    `);
    // The owner corrects the rows of every company, here and in later migrations, without being a superuser.
    await q.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "user_preferences"`);
  }
}
