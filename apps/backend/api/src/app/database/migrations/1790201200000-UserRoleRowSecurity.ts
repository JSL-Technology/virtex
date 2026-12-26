import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `user_roles` gets row-level security of its own (AUDIT-008).
 *
 * ## What was wrong
 *
 * An assignment gives a person a role, and with it a company's permissions. The table had no
 * policy and the application could write every privilege: any request of any company could read
 * who holds which role in every company, give itself a role of another company, or take another
 * company's administrator away. What kept them apart was a join on `roles.organization_id` in each
 * query, and `replaceRolesInOrganization` (`users/persistence/identity-writes.ts`).
 *
 * ## The policies, all for `virtex_app`
 *
 * An assignment has no company column: it is the company's whose role it is, and the policies ask
 * the role's accessor (`RoleRowSecurity1790201100000`), which reads `roles` outside its policies.
 *
 *   - `user_roles_own_reads` (SELECT): the person's own, in every company, for their principal.
 *   - `user_roles_company` (SELECT, INSERT, DELETE): the assignments of the acting company's roles.
 *     It gives and takes its own roles; it cannot assign another company's role, nor a platform
 *     role, which only an operator grants.
 *   - `user_roles_platform_reads` (SELECT): who among the acting company's members holds a platform
 *     role, which applies in every company they belong to. The members to notify and the access of
 *     a member are read from the company (`roles/contracts/member-access.contract.ts`).
 *   - `previous_version_sessions`: see the deployment notes.
 *
 * The application keeps SELECT, INSERT and DELETE: an assignment is given or taken, never edited,
 * and an UPDATE fails loudly (42501) instead of matching no row. The foreign keys still act:
 * deleting a person or a role deletes its assignments.
 *
 * ## Deployment and recovery
 *
 *   - `up` changes no data: grants, policies and RLS enabled and FORCED, in the migration's
 *     transaction. It needs the accessor, which `RoleRowSecurity1790201100000` creates.
 *   - This version reads a person's assignments in the person's unit of work and a company's in
 *     the company's; every assignment it writes is the acting company's.
 *   - The previous version over this schema (a rollback): it builds the principal from every
 *     assignment, before any company is in play, and its connections do not declare their person.
 *     `previous_version_sessions` gives them what their own schema did on this table; without it
 *     its sign-in finds no roles. The next version drops it (tools/db/awaiting-removal.json).
 *   - `down` drops the policies, disables RLS and gives the application UPDATE back: the table is
 *     exactly as before, no row lost. A bad release is undone by starting the previous image over
 *     this schema, not by reverting this migration (docs/operacion/releases-y-reversion.md).
 */
export class UserRoleRowSecurity1790201200000 implements MigrationInterface {
  name = 'UserRoleRowSecurity1790201200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const COMPANY = `NULLIF(current_setting('app.current_organization', true), '')::uuid`;
    const PERSON = `NULLIF(current_setting('app.current_user_id', true), '')::uuid`;

    await queryRunner.query(`ALTER TABLE "user_roles" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "user_roles" FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          REVOKE UPDATE, TRUNCATE ON "user_roles" FROM virtex_app;
          GRANT SELECT, INSERT, DELETE ON "user_roles" TO virtex_app;
          CREATE POLICY user_roles_own_reads ON "user_roles" FOR SELECT TO virtex_app
            USING ("user_id" = ${PERSON});
          CREATE POLICY user_roles_company ON "user_roles" TO virtex_app
            USING (public.virtex_role_of_acting_company("role_id"))
            WITH CHECK (public.virtex_role_of_acting_company("role_id"));
          CREATE POLICY user_roles_platform_reads ON "user_roles" FOR SELECT TO virtex_app
            USING (
              public.virtex_role_is_platform("role_id")
              AND EXISTS (SELECT 1 FROM public.user_organizations AS m
                           WHERE m.user_id = "user_roles"."user_id" AND m.organization_id = ${COMPANY})
            );
          -- The previous version's connections, which never declare their person: what their own
          -- schema gave them on this table (see the deployment notes above).
          CREATE POLICY previous_version_sessions ON "user_roles" TO virtex_app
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
    for (const policy of [
      'previous_version_sessions',
      'user_roles_platform_reads',
      'user_roles_company',
      'user_roles_own_reads',
      'schema_owner',
    ]) {
      await queryRunner.query(`DROP POLICY IF EXISTS ${policy} ON "user_roles"`);
    }
    await queryRunner.query(`ALTER TABLE "user_roles" NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "user_roles" DISABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "user_roles" TO virtex_app;
        END IF;
      END
      $$
    `);
  }
}
