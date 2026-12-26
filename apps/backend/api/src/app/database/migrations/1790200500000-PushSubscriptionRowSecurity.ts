import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `push_subscription` gets row-level security of its own (AUDIT-008).
 *
 * ## What was wrong
 *
 * A subscription is a browser registered to a person, and the table had no policy: any request of
 * any company could read every person's endpoints and keys — enough to push to their browser — or
 * delete them. What kept them apart was a `WHERE "userId" = …` in the controller and the service.
 *
 * ## The policies
 *
 *   - `push_subscription_owner_reads` and `push_subscription_owner_deletes`: the person's own
 *     subscriptions (`app.current_user_id`, ADR-0043), and nobody else's. There is no INSERT and
 *     no UPDATE policy for the application: subscribing goes through `push_subscription_claim`.
 *
 * ## Two bounded functions
 *
 *   - `push_endpoints_of(recipient)`: where to push a notice for `recipient` — their endpoints and
 *     keys. A company's job notifies its members, whose rows the policies above hide from it. The
 *     function is owned by `virtex_push_delivery`, whose own policy admits a subscription only if
 *     it is the claimed person's or belongs to an unsuspended member of the claimed company. So a
 *     company reaches its own members' browsers and nobody else's, whatever recipient it names,
 *     and with neither a person nor a company claimed the function refuses.
 *   - `push_subscription_claim(endpoint, p256dh, auth)`: registers this browser for the claimed
 *     person. An endpoint identifies a browser profile, not a person, and is unguessable; whoever
 *     presents it holds that browser, now signed in as them, so a row of another person for the
 *     same endpoint is removed first (PLT-NOT-01). The function is owned by `virtex_push_claims`,
 *     which can read only a row's id, endpoint and owner — never anyone's keys — delete by
 *     endpoint, and insert only for the claimed person. It returns nothing.
 *
 * Neither role logs in or bypasses row-level security.
 *
 * `push_endpoints_of` reads `user_organizations` as `virtex_push_delivery`. If that table gets
 * policies of its own, the role needs one there admitting the claimed company's memberships, or
 * pushes stop reaching members (they reach only the person themselves): the migration that adds
 * them must include it.
 *
 * ## Deployment and recovery
 *
 *   - `up` changes no data: roles (if missing), grants, functions and policies, and RLS enabled
 *     and FORCED, in the migration's transaction.
 *   - This version subscribes through `push_subscription_claim` and finds endpoints through
 *     `push_endpoints_of`.
 *   - The previous version over this schema (a rollback, docs/operacion/releases-y-reversion.md):
 *     its connections do not declare their person (`session-declarations.ts`), so
 *     `previous_version_sessions` gives them what their own schema did on this table, which had no
 *     row-level security. Without it registering a browser failed with a 500 (no INSERT policy) and
 *     it pushed to nobody. This version's connections always declare it, and `TenantIsolationCheck`
 *     refuses to start without the declaration: the policy opens nothing to them. The next version
 *     drops it (tools/db/awaiting-removal.json).
 *   - `down` drops the policies and the functions, revokes the roles' grants and disables RLS: the
 *     table is exactly as before, no row lost. The roles stay, as the other function owners do. A
 *     bad release is undone by starting the previous image over this schema, not by reverting this
 *     migration (docs/operacion/releases-y-reversion.md).
 */
export class PushSubscriptionRowSecurity1790200500000 implements MigrationInterface {
  name = 'PushSubscriptionRowSecurity1790200500000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const COMPANY = `NULLIF(current_setting('app.current_organization', true), '')::uuid`;
    const PERSON = `NULLIF(current_setting('app.current_user_id', true), '')::uuid`;

    for (const role of ['virtex_push_delivery', 'virtex_push_claims']) {
      await queryRunner.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
            CREATE ROLE ${role} NOLOGIN NOBYPASSRLS;
          END IF;
        END
        $$
      `);
      await queryRunner.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
    }
    await queryRunner.query(`GRANT SELECT ON "push_subscription" TO virtex_push_delivery`);
    await queryRunner.query(`GRANT SELECT ("user_id", "organization_id", "suspended_at") ON "user_organizations" TO virtex_push_delivery`);
    await queryRunner.query(`GRANT SELECT ("id", "endpoint", "userId"), DELETE ON "push_subscription" TO virtex_push_claims`);
    await queryRunner.query(`GRANT INSERT ("endpoint", "p256dh", "auth", "userId") ON "push_subscription" TO virtex_push_claims`);

    await queryRunner.query(`
      CREATE FUNCTION public.push_endpoints_of(recipient uuid)
        RETURNS TABLE (endpoint text, p256dh text, auth text)
        LANGUAGE plpgsql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        IF ${COMPANY} IS NULL AND ${PERSON} IS NULL THEN
          RAISE EXCEPTION 'push_endpoints_of acts for a company or a person, and neither is claimed'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        IF recipient IS NULL THEN
          RAISE EXCEPTION 'push_endpoints_of needs a recipient' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        RETURN QUERY
          SELECT s.endpoint::text, s.p256dh::text, s.auth::text
            FROM public.push_subscription AS s
           WHERE s."userId" = recipient;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.push_subscription_claim(endpoint text, p256dh text, auth text)
        RETURNS void
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        person uuid := ${PERSON};
      BEGIN
        IF person IS NULL THEN
          RAISE EXCEPTION 'push_subscription_claim registers a browser for a person, and none is claimed'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        IF endpoint IS NULL OR p256dh IS NULL OR auth IS NULL THEN
          RAISE EXCEPTION 'push_subscription_claim needs an endpoint and both keys' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        DELETE FROM public.push_subscription AS s WHERE s.endpoint = push_subscription_claim.endpoint;
        INSERT INTO public.push_subscription (endpoint, p256dh, auth, "userId")
        VALUES (push_subscription_claim.endpoint, push_subscription_claim.p256dh, push_subscription_claim.auth, person);
      END
      $$
    `);
    for (const [fn, owner] of [
      ['push_endpoints_of(uuid)', 'virtex_push_delivery'],
      ['push_subscription_claim(text, text, text)', 'virtex_push_claims'],
    ] as const) {
      await queryRunner.query(`ALTER FUNCTION public.${fn} OWNER TO ${owner}`);
      await queryRunner.query(`REVOKE ALL ON FUNCTION public.${fn} FROM PUBLIC`);
      await queryRunner.query(`
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
            GRANT EXECUTE ON FUNCTION public.${fn} TO virtex_app;
          END IF;
        END
        $$
      `);
    }

    await queryRunner.query(`ALTER TABLE "push_subscription" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "push_subscription" FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`CREATE POLICY push_subscription_owner_reads ON "push_subscription" FOR SELECT USING ("userId" = ${PERSON})`);
    await queryRunner.query(`CREATE POLICY push_subscription_owner_deletes ON "push_subscription" FOR DELETE USING ("userId" = ${PERSON})`);
    await queryRunner.query(`
      CREATE POLICY push_subscription_delivery_reads ON "push_subscription" FOR SELECT TO virtex_push_delivery
        USING (
          "userId" = ${PERSON}
          OR EXISTS (
            SELECT 1 FROM "user_organizations" AS m
             WHERE m.user_id = "push_subscription"."userId"
               AND m.organization_id = ${COMPANY}
               AND m.suspended_at IS NULL
          )
        )
    `);
    // The claim finds the endpoint wherever it is (it can read no keys) and inserts only for the
    // person claimed.
    await queryRunner.query(`CREATE POLICY push_subscription_claim_finds ON "push_subscription" FOR SELECT TO virtex_push_claims USING (true)`);
    await queryRunner.query(`CREATE POLICY push_subscription_claim_releases ON "push_subscription" FOR DELETE TO virtex_push_claims USING (true)`);
    await queryRunner.query(`
      CREATE POLICY push_subscription_claim_registers ON "push_subscription" FOR INSERT TO virtex_push_claims
        WITH CHECK ("userId" = ${PERSON})
    `);
    // The previous version, while it may still run over this schema: what its own schema let it do
    // on this table, which had no row-level security. Only to its connections, which do not declare
    // their person; this version's always do, and none of its rows open to them by this.
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          CREATE POLICY previous_version_sessions ON "push_subscription" TO virtex_app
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
    await queryRunner.query(`DROP POLICY IF EXISTS previous_version_sessions ON "push_subscription"`);
    for (const policy of [
      'push_subscription_claim_registers',
      'push_subscription_claim_releases',
      'push_subscription_claim_finds',
      'push_subscription_delivery_reads',
      'push_subscription_owner_deletes',
      'push_subscription_owner_reads',
    ]) {
      await queryRunner.query(`DROP POLICY IF EXISTS ${policy} ON "push_subscription"`);
    }
    await queryRunner.query(`ALTER TABLE "push_subscription" NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "push_subscription" DISABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`DROP POLICY IF EXISTS schema_owner ON "push_subscription"`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.push_subscription_claim(text, text, text)`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.push_endpoints_of(uuid)`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_push_delivery') THEN
          REVOKE ALL ON "push_subscription" FROM virtex_push_delivery;
          REVOKE ALL ON "user_organizations" FROM virtex_push_delivery;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_push_claims') THEN
          REVOKE ALL ON "push_subscription" FROM virtex_push_claims;
        END IF;
      END
      $$
    `);
  }
}
