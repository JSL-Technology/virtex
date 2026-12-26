import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `audit_logs` gets row-level security of its own (AUDIT-008).
 *
 * ## What was wrong
 *
 * The audit trail was classified CROSS_TENANT because `organization_id` is nullable: a failed
 * sign-in, a platform change or an access before any company exists belongs to no company. So the
 * table had no policy at all, and every request of every company could read every company's trail,
 * which records the before and after of each invoice, payment, bank account and permission. A
 * reader that forgot its `WHERE organization_id` would have listed another customer's books, and
 * the application role could append rows to any company's trail.
 *
 * Append-only it already was (`AuditLogAppendOnly1789340000000`: no UPDATE or DELETE grant, and a
 * trigger that refuses both). What it lacked was the WHO.
 *
 * ## The policies
 *
 *   - `audit_logs_company_trail` (SELECT): the rows of the current company.
 *   - `audit_logs_company_appends` (INSERT): a row of the current company, and of no other.
 *   - `audit_logs_own_events` (SELECT): a row that belongs to no company, for the person who did it
 *     (`app.current_user_id`, ADR-0043): one's own sign-ins, refused attempts, sessions.
 *   - `audit_logs_events_without_company` (INSERT, only for `virtex_audit_writer`): a row with no
 *     company. Nobody else appends one: an event that belongs to no company is written through
 *     `audit_append_without_company(events jsonb)`, a SECURITY DEFINER function owned by that role,
 *     which only inserts and always with `organization_id` NULL. Its owner logs in as nobody, has
 *     INSERT on this table and nothing else, and its own policy admits only rows of no company:
 *     even a defect in the function cannot write into a company's trail or read anything.
 *   - No UPDATE or DELETE policy, as before. Deleting a whole tenant still removes its rows when an
 *     operator does it (the append-only trigger allows exactly that), with a role this does not
 *     bind.
 *
 * ## Deployment and recovery
 *
 *   - `up` changes no data. It creates the writer role if it does not exist, the function, and the
 *     policies, and enables and FORCES row-level security, in the migration's transaction.
 *   - Order: this migration BEFORE the application version that calls the function (that version
 *     writes events without a company only through it).
 *   - The previous version over this schema (a rollback, docs/operacion/releases-y-reversion.md):
 *     its connections do not declare their person (`session-declarations.ts`), so
 *     `previous_version_sessions` gives them what their own schema did on this table, which had no
 *     row-level security. Without it, its events without a company (sign-ins, refused attempts,
 *     refreshes) were refused by the policy and only logged as audit failures: a rollback would
 *     have run without a trail of who signed in. This version's connections always declare it, and
 *     `TenantIsolationCheck` refuses to start without the declaration: the policy opens nothing to
 *     them. `virtex_session_declares_person()`, created here, is what the person tables ask; the
 *     next version drops it with their policies (tools/db/awaiting-removal.json).
 *   - `down` drops the policies and the function, revokes the writer's grant and disables row-level
 *     security: the table returns exactly to its previous state, and no row is lost. The role
 *     stays, as `virtex_inbound_lookup` does: it may hold grants elsewhere, and alone it can do
 *     nothing. A bad release is undone by starting the previous image over this schema, not by
 *     reverting this migration (docs/operacion/releases-y-reversion.md).
 *   - Rows written before this change by the account merge and by blocking an account for posting
 *     have no company (they did not pass it). They stay as they are: the trail is corrected by new
 *     rows, never by editing old ones. `SELECT count(*) FROM audit_logs WHERE organization_id IS
 *     NULL AND entity = 'accounts'` counts them.
 */
export class AuditLogsRowSecurity1790200200000 implements MigrationInterface {
  name = 'AuditLogsRowSecurity1790200200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const COMPANY = `NULLIF(current_setting('app.current_organization', true), '')::uuid`;
    const PERSON = `NULLIF(current_setting('app.current_user_id', true), '')::uuid`;

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_audit_writer') THEN
          CREATE ROLE virtex_audit_writer NOLOGIN NOBYPASSRLS;
        END IF;
      END
      $$
    `);
    await queryRunner.query(`GRANT USAGE ON SCHEMA public TO virtex_audit_writer`);
    await queryRunner.query(`GRANT INSERT ON "audit_logs" TO virtex_audit_writer`);

    await queryRunner.query(`
      CREATE FUNCTION public.audit_append_without_company(events jsonb) RETURNS integer
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        appended integer;
      BEGIN
        IF events IS NULL OR jsonb_typeof(events) <> 'array' THEN
          RAISE EXCEPTION 'audit_append_without_company expects a JSON array of events'
            USING ERRCODE = 'invalid_parameter_value';
        END IF;
        INSERT INTO public.audit_logs
               (user_id, api_key_id, organization_id, entity, entity_id, "actionType", ip_address, previous_value, new_value)
        SELECT e.user_id, e.api_key_id, NULL, e.entity, e.entity_id, e.action::public.audit_logs_actiontype_enum,
               e.ip_address, e.previous_value, e.new_value
          FROM jsonb_to_recordset(events) AS e(
                 user_id uuid, api_key_id uuid, entity text, entity_id text, action text,
                 ip_address text, previous_value jsonb, new_value jsonb);
        GET DIAGNOSTICS appended = ROW_COUNT;
        RETURN appended;
      END
      $$
    `);
    await queryRunner.query(`ALTER FUNCTION public.audit_append_without_company(jsonb) OWNER TO virtex_audit_writer`);
    await queryRunner.query(`REVOKE ALL ON FUNCTION public.audit_append_without_company(jsonb) FROM PUBLIC`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT EXECUTE ON FUNCTION public.audit_append_without_company(jsonb) TO virtex_app;
        END IF;
      END
      $$
    `);

    await queryRunner.query(`ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`
      CREATE POLICY audit_logs_company_trail ON "audit_logs" FOR SELECT
        USING ("organization_id" = ${COMPANY})
    `);
    await queryRunner.query(`
      CREATE POLICY audit_logs_company_appends ON "audit_logs" FOR INSERT
        WITH CHECK ("organization_id" = ${COMPANY})
    `);
    await queryRunner.query(`
      CREATE POLICY audit_logs_own_events ON "audit_logs" FOR SELECT
        USING ("organization_id" IS NULL AND "user_id" = ${PERSON})
    `);
    await queryRunner.query(`
      CREATE POLICY audit_logs_events_without_company ON "audit_logs" FOR INSERT TO virtex_audit_writer
        WITH CHECK ("organization_id" IS NULL)
    `);
    // Whether the connection is this version's, which declares its person when it opens
    // (session-declarations.ts): from it an empty `app.current_user_id` is nobody. From one that
    // does not declare it — the previous version's — it is «not said», and the policies of the person
    // tables hold it to the previous version's own guarantees (`previous_version_sessions`). The
    // next version drops both. Inlined by the planner: SQL, STABLE, no SET clause, every name pinned.
    await queryRunner.query(`
      CREATE FUNCTION public.virtex_session_declares_person() RETURNS boolean
        LANGUAGE sql STABLE PARALLEL SAFE
      AS $$
        SELECT COALESCE(pg_catalog.current_setting('app.declares_person', true), '') OPERATOR(pg_catalog.=) 'on'
      $$
    `);
    // The previous version, while it may still run over this schema: what its own schema let it do
    // on this table, which had no row-level security. Only to its connections, which do not declare
    // their person; this version's always do, and none of its rows open to them by this.
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          CREATE POLICY previous_version_sessions ON "audit_logs" TO virtex_app
            USING (NOT public.virtex_session_declares_person())
            WITH CHECK (NOT public.virtex_session_declares_person());
        END IF;
      END
      $$
    `);
    // The schema's owner maintains every company's rows here too, as on every table under row-level
    // security (SchemaOwnerMaintainsEveryRow1790134400000); verify:rls refuses a table without it.
    await queryRunner.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP POLICY IF EXISTS previous_version_sessions ON "audit_logs"`);
    for (const policy of [
      'audit_logs_events_without_company',
      'audit_logs_own_events',
      'audit_logs_company_appends',
      'audit_logs_company_trail',
    ]) {
      await queryRunner.query(`DROP POLICY IF EXISTS ${policy} ON "audit_logs"`);
    }
    await queryRunner.query(`ALTER TABLE "audit_logs" NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "audit_logs" DISABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`DROP POLICY IF EXISTS schema_owner ON "audit_logs"`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.audit_append_without_company(jsonb)`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_audit_writer') THEN
          REVOKE INSERT ON "audit_logs" FROM virtex_audit_writer;
        END IF;
      END
      $$
    `);    // After the policies of the other person tables, which their own migrations drop first.
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.virtex_session_declares_person()`);
  }
}
