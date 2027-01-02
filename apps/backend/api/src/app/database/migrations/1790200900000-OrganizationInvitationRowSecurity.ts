import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `organization_invitations` gets row-level security of its own (AUDIT-008).
 *
 * ## What was wrong
 *
 * An invitation is a company asking an existing account to join it. The table had no policy: any
 * request of any company could list every company's invitations — who is being recruited, with
 * which role — and accept, decline or revoke any of them, or invite on another company's behalf.
 * What kept them apart was a `WHERE organization_id = …` or `WHERE user_id = …` in the service.
 *
 * ## The policies
 *
 *   - `invitations_company_reads` (SELECT) and `invitations_company_writes` (INSERT, UPDATE): the
 *     company that invites. It sends, refreshes and withdraws its own invitations, and the
 *     acceptance — which grants the membership and the role IN that company — is written as it.
 *   - `invitations_addressee_reads` (SELECT): the person invited (`app.current_user_id`), from
 *     whichever company they are acting in, which is not the one inviting. Their answer is not an
 *     UPDATE policy: a person who could update their own invitation could also rewrite its company
 *     or its role. Declining is `organization_invitation_decline`, and accepting is the inviting
 *     company's write.
 *   - No DELETE policy: nothing deletes an invitation; a company's go with it.
 *
 * ## Declining: `organization_invitation_decline(invitation)`
 *
 * Marks the claimed person's own PENDING, unexpired invitation `DECLINED`, and returns whether it
 * did. «Not found», «not yours», «answered» and «expired» are the same `false`, so it tells nothing
 * about other people's invitations. It is owned by `virtex_invitation_answers`, which logs in as
 * nobody, whose policies admit only the claimed person's invitations, and which may update only the
 * status and the date of the answer.
 *
 * ## Deployment and recovery
 *
 *   - `up` changes no data: role (if missing), grants, the function and the policies, and RLS
 *     enabled and FORCED, in the migration's transaction.
 *   - This version declines through the function, and reads an addressee's invitations in a unit
 *     of work that carries the person.
 *   - The previous version over this schema (a rollback, docs/operacion/releases-y-reversion.md):
 *     its connections do not declare their person (`session-declarations.ts`), so
 *     `previous_version_sessions` gives them what their own schema did on this table, which had no
 *     row-level security. Without it the addressee's list was empty and declining found nothing:
 *     it lists, reads and declines with the person in a WHERE, from the company they act in, and
 *     never stamps the person. Its acceptance writes as the inviting company and was unaffected.
 *     This version's connections always declare it, and `TenantIsolationCheck` refuses to start
 *     without the declaration: the policy opens nothing to them. The next version drops it
 *     (tools/db/awaiting-removal.json).
 *   - `down` drops the policies and the function, revokes the role's grants and disables RLS: the
 *     table is exactly as before, no row lost. The role stays, as the other function owners do. A
 *     bad release is undone by starting the previous image over this schema, not by reverting this
 *     migration (docs/operacion/releases-y-reversion.md).
 */
export class OrganizationInvitationRowSecurity1790200900000 implements MigrationInterface {
  name = 'OrganizationInvitationRowSecurity1790200900000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const COMPANY = `NULLIF(current_setting('app.current_organization', true), '')::uuid`;
    const PERSON = `NULLIF(current_setting('app.current_user_id', true), '')::uuid`;

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_invitation_answers') THEN
          CREATE ROLE virtex_invitation_answers NOLOGIN NOBYPASSRLS;
        END IF;
      END
      $$
    `);
    await queryRunner.query(`GRANT USAGE ON SCHEMA public TO virtex_invitation_answers`);
    await queryRunner.query(
      `GRANT SELECT ("id", "user_id", "status", "expires_at"), UPDATE ("status", "responded_at") ON "organization_invitations" TO virtex_invitation_answers`,
    );

    await queryRunner.query(`
      CREATE FUNCTION public.organization_invitation_decline(invitation uuid)
        RETURNS boolean
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        person uuid := ${PERSON};
      BEGIN
        IF person IS NULL THEN
          RAISE EXCEPTION 'organization_invitation_decline answers for a person, and none is claimed'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        UPDATE public.organization_invitations AS i
           SET status = 'DECLINED', responded_at = now()
         WHERE i.id = invitation AND i.user_id = person AND i.status = 'PENDING' AND i.expires_at > now();
        RETURN FOUND;
      END
      $$
    `);
    await queryRunner.query(`ALTER FUNCTION public.organization_invitation_decline(uuid) OWNER TO virtex_invitation_answers`);
    await queryRunner.query(`REVOKE ALL ON FUNCTION public.organization_invitation_decline(uuid) FROM PUBLIC`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT EXECUTE ON FUNCTION public.organization_invitation_decline(uuid) TO virtex_app;
        END IF;
      END
      $$
    `);

    await queryRunner.query(`ALTER TABLE "organization_invitations" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "organization_invitations" FORCE ROW LEVEL SECURITY`);
    const OWN_COMPANY = `"organization_id" = ${COMPANY}`;
    const ADDRESSEE = `"user_id" = ${PERSON}`;
    await queryRunner.query(`CREATE POLICY invitations_company_reads ON "organization_invitations" FOR SELECT USING (${OWN_COMPANY})`);
    await queryRunner.query(`CREATE POLICY invitations_company_sends ON "organization_invitations" FOR INSERT WITH CHECK (${OWN_COMPANY})`);
    await queryRunner.query(
      `CREATE POLICY invitations_company_updates ON "organization_invitations" FOR UPDATE USING (${OWN_COMPANY}) WITH CHECK (${OWN_COMPANY})`,
    );
    await queryRunner.query(`CREATE POLICY invitations_addressee_reads ON "organization_invitations" FOR SELECT USING (${ADDRESSEE})`);
    // The decline function, for the claimed person's own invitations and no one else's.
    await queryRunner.query(`
      CREATE POLICY invitations_addressee_declines ON "organization_invitations" FOR UPDATE TO virtex_invitation_answers
        USING (${ADDRESSEE}) WITH CHECK (${ADDRESSEE})
    `);
    // The previous version's connections, which never declare their person: what their own schema
    // gave them on this table (see the deployment notes above).
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          CREATE POLICY previous_version_sessions ON "organization_invitations" TO virtex_app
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
    await queryRunner.query(`DROP POLICY IF EXISTS previous_version_sessions ON "organization_invitations"`);
    for (const policy of [
      'invitations_addressee_declines',
      'invitations_addressee_reads',
      'invitations_company_updates',
      'invitations_company_sends',
      'invitations_company_reads',
    ]) {
      await queryRunner.query(`DROP POLICY IF EXISTS ${policy} ON "organization_invitations"`);
    }
    await queryRunner.query(`DROP POLICY IF EXISTS schema_owner ON "organization_invitations"`);
    await queryRunner.query(`ALTER TABLE "organization_invitations" NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "organization_invitations" DISABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.organization_invitation_decline(uuid)`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_invitation_answers') THEN
          REVOKE ALL ON "organization_invitations" FROM virtex_invitation_answers;
        END IF;
      END
      $$
    `);
  }
}
