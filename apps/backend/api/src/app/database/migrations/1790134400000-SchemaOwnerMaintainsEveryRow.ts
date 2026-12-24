import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The owner of the schema can maintain every company's rows without being a superuser (audit
 * 2026-12-18, R-14). No managed PostgreSQL grants one, nor does it promise `BYPASSRLS`, and with
 * `FORCE ROW LEVEL SECURITY` the policies apply to the owner too: a migration that corrected rows
 * found none and said nothing, the control plane's checks read an empty directory, and `pg_dump`
 * refused to dump.
 *
 * `virtex_let_owner_maintain()` gives the owner, by name, a policy of its own on each of its tables.
 * The API never connects as the owner: it refuses to start if it does (`TenantIsolationCheck`).
 *
 * A migration that adds a table under row-level security ends by calling it, and `verify:rls`
 * refuses a table without that policy. Calling it again as another owner, as after restoring a
 * dump elsewhere, gives the policy to that one.
 */
export class SchemaOwnerMaintainsEveryRow1790134400000 implements MigrationInterface {
  name = 'SchemaOwnerMaintainsEveryRow1790134400000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE OR REPLACE FUNCTION virtex_let_owner_maintain() RETURNS integer
      LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
      DECLARE
        given integer := 0;
        t record;
      BEGIN
        FOR t IN
          SELECT c.oid::regclass AS name
            FROM pg_class c
           WHERE c.relkind IN ('r', 'p') AND c.relrowsecurity AND pg_get_userbyid(c.relowner) = current_user
             AND NOT EXISTS (
               SELECT 1 FROM pg_policy p
                WHERE p.polrelid = c.oid AND p.polname = 'schema_owner' AND p.polroles = ARRAY[c.relowner])
        LOOP
          EXECUTE format('DROP POLICY IF EXISTS schema_owner ON %s', t.name);
          EXECUTE format('CREATE POLICY schema_owner ON %s TO CURRENT_USER USING (true) WITH CHECK (true)', t.name);
          given := given + 1;
        END LOOP;
        RETURN given;
      END
      $$`);
    await q.query(`REVOKE ALL ON FUNCTION virtex_let_owner_maintain() FROM PUBLIC`);
    await q.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      DO $$
      DECLARE t record;
      BEGIN
        FOR t IN SELECT polrelid::regclass AS name FROM pg_policy WHERE polname = 'schema_owner' LOOP
          EXECUTE format('DROP POLICY schema_owner ON %s', t.name);
        END LOOP;
      END
      $$`);
    await q.query(`DROP FUNCTION virtex_let_owner_maintain()`);
  }
}
