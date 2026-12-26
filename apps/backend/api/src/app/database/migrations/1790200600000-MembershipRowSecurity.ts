import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `user_organizations` gets row-level security of its own (AUDIT-008).
 *
 * ## What was wrong
 *
 * A membership says a person may act in a company. The table had no policy: any request of any
 * company could list who belongs to every other company, grant itself into one, lift another
 * company's suspension of someone, or remove a person from a company that is not its own. What kept
 * them apart was a `WHERE organization_id = …` in each of the ~40 places that read it.
 *
 * ## The policies
 *
 *   - `memberships_own_reads` (SELECT): the person's own memberships, in every company
 *     (`app.current_user_id`, ADR-0043). Authentication lists them to know where they may act, and
 *     does so in the person's unit of work.
 *   - `memberships_company_reads` (SELECT): the company's members (`app.current_organization`).
 *   - `memberships_company_grants`, `_updates`, `_revokes` (INSERT, UPDATE, DELETE): a company
 *     grants, suspends, reinstates and revokes memberships IN ITSELF, and in no other company. A
 *     person cannot grant themselves anything: accepting an invitation writes as the inviting
 *     company, and creating or linking a company writes as that company.
 *
 * Every other role with policies here sees through the same policies (they apply to PUBLIC):
 * `virtex_push_delivery` (`PushSubscriptionRowSecurity1790200500000`) reads the claimed company's
 * memberships and the claimed person's, which is the bound its own policy assumes.
 *
 * ## Leaving a company: `membership_leave(person)`
 *
 * When a company removes someone, the application asked «do they still belong somewhere?» to decide
 * whether to delete the identity, and «where?» to move their home company. Under the policies above
 * the company sees only its own members, so it would count zero and delete a person who still works
 * in another company. The function answers that inside the database, for the claimed company only:
 *
 *   - it removes the person's membership in the claimed company, and returns `not_member` if they
 *     had none — so a company can ask nothing about a stranger;
 *   - if they belong nowhere else, it returns `gone`, and the application deletes the identity;
 *   - otherwise it returns `stays` and, if their home company (`users.organization_id`) was the one
 *     they left, moves it to another membership — the least recently suspended first, then the
 *     oldest. The caller learns neither which companies those are nor how many.
 *
 * It is owned by `virtex_memberships`, which logs in as nobody, reads only who belongs where (no
 * other column), deletes only in the claimed company, and updates only `users.organization_id`.
 *
 * ## Deployment and recovery
 *
 *   - `up` changes no data: role (if missing), grants, the function and the policies, and RLS
 *     enabled and FORCED, in the migration's transaction.
 *   - This version lists memberships in the person's unit of work, removes members through
 *     `membership_leave`, and grants a linked company's membership as that company.
 *   - The previous version over this schema (a rollback, docs/operacion/releases-y-reversion.md):
 *     its connections do not declare their person (`session-declarations.ts`), so
 *     `previous_version_sessions` gives them what their own schema did on this table, which had no
 *     row-level security. Without it a person saw only the company they signed in to and switching
 *     to another was refused (403). This version's connections always declare it, and
 *     `TenantIsolationCheck` refuses to start without the declaration: the policy opens nothing to
 *     them. The next version drops it (tools/db/awaiting-removal.json).
 *   - `down` drops the policies and the function, revokes the role's grants and disables RLS: the
 *     table is exactly as before, no row lost. The role stays, as the other function owners do. A
 *     bad release is undone by starting the previous image over this schema, not by reverting this
 *     migration (docs/operacion/releases-y-reversion.md).
 */
export class MembershipRowSecurity1790200600000 implements MigrationInterface {
  name = 'MembershipRowSecurity1790200600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const COMPANY = `NULLIF(current_setting('app.current_organization', true), '')::uuid`;
    const PERSON = `NULLIF(current_setting('app.current_user_id', true), '')::uuid`;

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_memberships') THEN
          CREATE ROLE virtex_memberships NOLOGIN NOBYPASSRLS;
        END IF;
      END
      $$
    `);
    await queryRunner.query(`GRANT USAGE ON SCHEMA public TO virtex_memberships`);
    await queryRunner.query(
      `GRANT SELECT ("user_id", "organization_id", "created_at", "suspended_at"), DELETE ON "user_organizations" TO virtex_memberships`,
    );
    await queryRunner.query(`GRANT SELECT ("id", "organization_id"), UPDATE ("organization_id") ON "users" TO virtex_memberships`);

    await queryRunner.query(`
      CREATE FUNCTION public.membership_leave(person uuid)
        RETURNS text
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        company uuid := ${COMPANY};
        next_home uuid;
      BEGIN
        IF company IS NULL THEN
          RAISE EXCEPTION 'membership_leave acts for a company, and none is claimed'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        IF person IS NULL THEN
          RAISE EXCEPTION 'membership_leave needs a person' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        DELETE FROM public.user_organizations AS m WHERE m.user_id = person AND m.organization_id = company;
        IF NOT FOUND THEN
          RETURN 'not_member';
        END IF;
        SELECT m.organization_id INTO next_home
          FROM public.user_organizations AS m
         WHERE m.user_id = person
         ORDER BY (m.suspended_at IS NOT NULL), m.created_at
         LIMIT 1;
        IF next_home IS NULL THEN
          RETURN 'gone';
        END IF;
        UPDATE public.users AS u SET organization_id = next_home WHERE u.id = person AND u.organization_id = company;
        RETURN 'stays';
      END
      $$
    `);
    await queryRunner.query(`ALTER FUNCTION public.membership_leave(uuid) OWNER TO virtex_memberships`);
    await queryRunner.query(`REVOKE ALL ON FUNCTION public.membership_leave(uuid) FROM PUBLIC`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT EXECUTE ON FUNCTION public.membership_leave(uuid) TO virtex_app;
        END IF;
      END
      $$
    `);

    await queryRunner.query(`ALTER TABLE "user_organizations" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "user_organizations" FORCE ROW LEVEL SECURITY`);
    const OWN_COMPANY = `"organization_id" = ${COMPANY}`;
    await queryRunner.query(`CREATE POLICY memberships_own_reads ON "user_organizations" FOR SELECT USING ("user_id" = ${PERSON})`);
    await queryRunner.query(`CREATE POLICY memberships_company_reads ON "user_organizations" FOR SELECT USING (${OWN_COMPANY})`);
    await queryRunner.query(`CREATE POLICY memberships_company_grants ON "user_organizations" FOR INSERT WITH CHECK (${OWN_COMPANY})`);
    await queryRunner.query(
      `CREATE POLICY memberships_company_updates ON "user_organizations" FOR UPDATE USING (${OWN_COMPANY}) WITH CHECK (${OWN_COMPANY})`,
    );
    await queryRunner.query(`CREATE POLICY memberships_company_revokes ON "user_organizations" FOR DELETE USING (${OWN_COMPANY})`);
    // The function finds where else the person belongs (it reads no other column) and deletes only
    // in the claimed company.
    await queryRunner.query(`CREATE POLICY memberships_leave_finds ON "user_organizations" FOR SELECT TO virtex_memberships USING (true)`);
    // The previous version, while it may still run over this schema: what its own schema let it do
    // on this table, which had no row-level security. Only to its connections, which do not declare
    // their person; this version's always do, and none of its rows open to them by this.
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          CREATE POLICY previous_version_sessions ON "user_organizations" TO virtex_app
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
    await queryRunner.query(`DROP POLICY IF EXISTS previous_version_sessions ON "user_organizations"`);
    for (const policy of [
      'memberships_leave_finds',
      'memberships_company_revokes',
      'memberships_company_updates',
      'memberships_company_grants',
      'memberships_company_reads',
      'memberships_own_reads',
    ]) {
      await queryRunner.query(`DROP POLICY IF EXISTS ${policy} ON "user_organizations"`);
    }
    await queryRunner.query(`ALTER TABLE "user_organizations" NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "user_organizations" DISABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`DROP POLICY IF EXISTS schema_owner ON "user_organizations"`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.membership_leave(uuid)`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_memberships') THEN
          REVOKE ALL ON "user_organizations" FROM virtex_memberships;
          REVOKE ALL ON "users" FROM virtex_memberships;
        END IF;
      END
      $$
    `);
  }
}
