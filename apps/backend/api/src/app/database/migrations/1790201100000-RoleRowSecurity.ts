import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `roles` gets row-level security of its own (AUDIT-008).
 *
 * ## What was wrong
 *
 * A role is a company's set of permissions (`organization_id`), or a platform role that applies
 * everywhere (`organization_id IS NULL`, seeded, held only by operators). The table had no policy:
 * any request of any company could read every company's roles — their names and what each one
 * allows — and create, rewrite or delete them. What kept them apart was a
 * `WHERE organization_id = …` in each service.
 *
 * ## The policies, all for `virtex_app`
 *
 *   - `roles_company` (ALL): the company administers its own roles. It cannot create a platform
 *     role nor move a role to another company (WITH CHECK).
 *   - `roles_platform_reads` (SELECT): the platform roles, a catalogue with no company's data.
 *   - `roles_held_reads` (SELECT): the roles the person (`app.current_user_id`) holds, in any
 *     company. Building the principal reads them all, in the person's unit of work, and keeps per
 *     request the ones of the company it acts in (`UserIdentityService.permissionsFor`).
 *   - `roles_offered_reads` (SELECT): the role an invitation addressed to the person offers, so
 *     the addressee sees what they are being asked to join as, from the company they act in.
 *   - `previous_version_sessions`: see the deployment notes.
 *
 * They name `virtex_app` instead of applying to every role because of the accessor below: the role
 * that owns it must see the table under its own policy only. Under the policies above it would
 * follow `roles_held_reads` into `user_roles`, whose policies call the accessor again.
 *
 * ## The accessor: `virtex_role_of_acting_company(role)`, `virtex_role_is_platform(role)`
 *
 * Whether a role is the acting company's, and whether it is a platform role. `user_roles` has no
 * company of its own: an assignment is the company's whose role it is, and its policies ask these
 * (`UserRoleRowSecurity1790201200000`). They cannot read `roles` under its policies, because
 * `roles_held_reads` reads `user_roles` and PostgreSQL refuses the cycle (42P17). They are owned
 * by `virtex_role_directory`, which logs in as nobody and may read only `id` and `organization_id`
 * of this table. Each answers yes or no about one role: the first only about the acting company,
 * which already sees its roles; the second about the platform catalogue, which everyone sees.
 *
 * ## Deployment and recovery
 *
 *   - `up` changes no data: the role (if missing), its grants, the two functions, the policies and
 *     RLS enabled and FORCED, in the migration's transaction.
 *   - This version reads a person's roles in the person's unit of work (`UsersService.
 *     findUserByIdForAuth`), a company's in the company's, and looks up an identity provider's
 *     default role in its company (`EnterpriseSsoService`).
 *   - The previous version over this schema (a rollback, docs/operacion/releases-y-reversion.md):
 *     its connections do not declare their person (`session-declarations.ts`), and it builds the
 *     principal before any company is in play, from every role the person holds. Without
 *     `previous_version_sessions` its sign-in would find no roles: no permission anywhere. With it,
 *     it reads and writes this table as its own schema let it, which had no row-level security.
 *     This version's connections always declare their person, and `TenantIsolationCheck` refuses
 *     to start without the declaration: the policy opens nothing to them. The next version drops
 *     it (tools/db/awaiting-removal.json).
 *   - `down` drops the policies and the functions, revokes the role's grant and disables RLS: the
 *     table is exactly as before, no row lost. The role stays, as the other function owners do. A
 *     bad release is undone by starting the previous image over this schema, not by reverting this
 *     migration (docs/operacion/releases-y-reversion.md).
 */
export class RoleRowSecurity1790201100000 implements MigrationInterface {
  name = 'RoleRowSecurity1790201100000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const COMPANY = `NULLIF(current_setting('app.current_organization', true), '')::uuid`;
    const PERSON = `NULLIF(current_setting('app.current_user_id', true), '')::uuid`;

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_role_directory') THEN
          CREATE ROLE virtex_role_directory NOLOGIN NOBYPASSRLS;
        END IF;
      END
      $$
    `);
    await queryRunner.query(`GRANT USAGE ON SCHEMA public TO virtex_role_directory`);
    await queryRunner.query(`GRANT SELECT ("id", "organization_id") ON "roles" TO virtex_role_directory`);

    for (const [name, condition] of [
      ['virtex_role_of_acting_company', `r.organization_id = ${COMPANY}`],
      ['virtex_role_is_platform', `r.organization_id IS NULL`],
    ]) {
      await queryRunner.query(`
        CREATE FUNCTION public.${name}(candidate uuid)
          RETURNS boolean
          LANGUAGE sql
          STABLE
          SECURITY DEFINER
          SET search_path = pg_catalog, pg_temp
        AS $$
          SELECT EXISTS (SELECT 1 FROM public.roles AS r WHERE r.id = candidate AND ${condition})
        $$
      `);
      await queryRunner.query(`ALTER FUNCTION public.${name}(uuid) OWNER TO virtex_role_directory`);
      await queryRunner.query(`REVOKE ALL ON FUNCTION public.${name}(uuid) FROM PUBLIC`);
      await queryRunner.query(`
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
            GRANT EXECUTE ON FUNCTION public.${name}(uuid) TO virtex_app;
          END IF;
        END
        $$
      `);
    }

    await queryRunner.query(`ALTER TABLE "roles" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "roles" FORCE ROW LEVEL SECURITY`);
    // The accessor's owner, under this policy and no other.
    await queryRunner.query(`CREATE POLICY roles_directory_reads ON "roles" FOR SELECT TO virtex_role_directory USING (true)`);
    const OWN_COMPANY = `"organization_id" = ${COMPANY}`;
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          CREATE POLICY roles_company ON "roles" TO virtex_app
            USING (${OWN_COMPANY}) WITH CHECK (${OWN_COMPANY});
          CREATE POLICY roles_platform_reads ON "roles" FOR SELECT TO virtex_app
            USING ("organization_id" IS NULL);
          CREATE POLICY roles_held_reads ON "roles" FOR SELECT TO virtex_app
            USING (EXISTS (SELECT 1 FROM public.user_roles AS ur WHERE ur.role_id = "roles"."id" AND ur.user_id = ${PERSON}));
          CREATE POLICY roles_offered_reads ON "roles" FOR SELECT TO virtex_app
            USING (EXISTS (SELECT 1 FROM public.organization_invitations AS i WHERE i.role_id = "roles"."id" AND i.user_id = ${PERSON}));
          -- The previous version's connections, which never declare their person: what their own
          -- schema gave them on this table (see the deployment notes above).
          CREATE POLICY previous_version_sessions ON "roles" TO virtex_app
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
      'roles_offered_reads',
      'roles_held_reads',
      'roles_platform_reads',
      'roles_company',
      'roles_directory_reads',
      'schema_owner',
    ]) {
      await queryRunner.query(`DROP POLICY IF EXISTS ${policy} ON "roles"`);
    }
    await queryRunner.query(`ALTER TABLE "roles" NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "roles" DISABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.virtex_role_is_platform(uuid)`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.virtex_role_of_acting_company(uuid)`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_role_directory') THEN
          REVOKE ALL ON "roles" FROM virtex_role_directory;
        END IF;
      END
      $$
    `);
  }
}
