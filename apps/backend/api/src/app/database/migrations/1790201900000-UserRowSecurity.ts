import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `users` gets row-level security of its own (AUDIT-008, 5e-7).
 *
 * ## What was wrong
 *
 * One row per person, platform-wide: their name, address, phone, photo, home company, the status
 * that blocks them and the hash of a pending invitation. The table had no policy. A connection
 * acting for nobody read all of it (273 people of 88 companies in the test database, with the 3
 * pending invitation hashes), and a request of one company renamed 272 people who were neither of
 * its home nor its members. And around it:
 *
 *   - A person homed in a company had a membership there only if the path that created them wrote
 *     it. Enterprise SSO never did; the sign-in wrote it later (`MembershipService.listFor`, the
 *     event `membership_row_missing`), a write on the sign-in path that called itself a «remiendo».
 *   - `membership_leave` answered `gone` for a person with no membership left anywhere, and the
 *     caller deleted them. A person homed in another company with no membership row there (what
 *     SSO left until a first sign-in) was deleted platform-wide by a company they were a member of.
 *   - A company's screens name the authors of its records — the audit trail, approvals, collection
 *     activities, adjustments, account history, books, keys and webhooks — and half of them (10 of
 *     the 20 company–author pairs of the test database's audit trail) are no longer its members.
 *     A policy of current members alone would have erased those names.
 *
 * ## The policies
 *
 *   - `users_own` (SELECT): the claimed person's row.
 *   - `users_own_changes` (UPDATE): the claimed person changes their own row while it is ACTIVE,
 *     and leaves it ACTIVE: a blocked, pending or inactive account does not change itself, and
 *     nobody lifts or sets their own block. Redeeming an invitation (PENDING to ACTIVE) is
 *     `user_invitation_redeem`.
 *   - `users_company_people` (SELECT): a company sees the people whose home it is and its members,
 *     suspended ones included.
 *   - `users_company_home_changes` (UPDATE) and `users_company_arrivals` (INSERT): only the home
 *     company changes or creates a person, and the row stays homed there. Every other company
 *     governs its membership, not the person.
 *   - Nobody deletes a person directly: `membership_leave` does, once nobody else has them.
 *   - `users_memberships`, `users_credentials`, `users_session_registry`, `users_people_directory`:
 *     the bounded functions of `virtex_memberships`, `virtex_user_credentials`,
 *     `virtex_session_registry` and `virtex_people_directory`, each bounded by its grants and its
 *     own WHERE.
 *
 * ## Invariants the database now holds
 *
 *   - **A person's home is one of their companies.** `users_join_home` writes the membership of a
 *     person's home company when the row is created or its home changes, if it is missing. The
 *     memberships missing today are written here. The sign-in no longer writes anything.
 *   - **A home moves only when the person leaves it.** `users_home_moves_by_leaving` refuses, in a
 *     session of this version, any change of `organization_id` to a company that is not made by
 *     `membership_leave`. A move to none (the company deleted, `ON DELETE SET NULL`) is allowed.
 *   - **A person goes only when nobody has them.** `membership_leave` locks the person, removes the
 *     claimed company's membership and then: if another membership remains, moves the home there
 *     when it was this company and answers `stays`; if none remains and the home was this company
 *     or none, deletes the person and answers `gone`; if none remains but the home is another
 *     company, answers `stays`. Locked first, so two companies letting the same person go at once
 *     decide one after the other, each on what the other committed.
 *
 * ## The people a company has had: `organization_people`
 *
 * One row per company and person who has ever belonged to it, written by `organization_people_record`
 * when a membership is created and never deleted but with the person or the company. It is what
 * lets a company name the authors of its records after they leave, through
 * `organization_people_names`, which gives their names and nothing else. Filled here from the
 * memberships, the homes, the audit trail and the author columns of the company's tables.
 *
 * ## Bounded functions of `virtex_people_directory`
 *
 *   - `user_mail_recipient(address)`: who an address names, and what an email to them needs: their
 *     id, address, first name and language. For the steps that start from an address the caller
 *     has not proven (a sign-in, a reset request, an invitation to an existing account) and the
 *     checks that an address is free.
 *   - `user_invitation_holder(token_hash)`: whose pending, unexpired invitation this is, and their
 *     first name.
 *   - `user_invitation_redeem(token_hash)`: the claimed person's invitation, spent: the account
 *     ACTIVE, its address verified, the token cleared. Only for the person it names, once.
 *   - `organization_people_names(people)`: the names of the people of the claimed company, past and
 *     present (`organization_people`).
 *   - `invitation_invitees(invitations)`: the address and name of whom the claimed company has
 *     invited and not yet heard from.
 *   - `invitation_inviters(invitations)`: the name of who invited the claimed person, for the
 *     invitations they have not answered.
 *
 * Their owner logs in as nobody, does not bypass row-level security, reads only the columns those
 * functions return or compare, and updates only what redeeming an invitation changes.
 *
 * ## What they do not bound
 *
 * As `UserSecurityRowSecurity1790201800000`: they bound what a connection acting for nobody, or for
 * another context, can reach. They do not bound the application's own code: running as
 * `virtex_app` it can find a person's id by their address and claim that person. Row-level
 * security does not defend against the server; what claims a person is bounded by review,
 * `verify:security` and the audit trail.
 *
 * ## Deployment and recovery
 *
 *   - `up`, in the migration's transaction: the ledger table, the roles and their grants, the home
 *     memberships that are missing, the ledger's rows, the functions and triggers, the new
 *     `membership_leave`, the policies, with RLS enabled and FORCED on `users` and
 *     `organization_people`.
 *   - The previous version over this schema (a rollback, docs/operacion/releases-y-reversion.md):
 *     its connections do not declare their person, so `previous_version_sessions` gives them what
 *     their own schema did on `users`, which had no row-level security, and the home-move guard
 *     does not apply to them. It provisions SSO people without a membership, which
 *     `users_join_home` writes for it; it moves a home itself when it removes a member, which the
 *     same trigger finds already in place; it does not call `membership_leave`. The ledger is
 *     written by the database whichever version creates the membership. The next version drops
 *     the policy (tools/db/awaiting-removal.json).
 *   - `down` drops the policies, triggers and functions, puts back the previous `membership_leave`,
 *     revokes the roles' grants, disables RLS and drops `organization_people`. The home memberships
 *     it wrote stay: each is what the sign-in would have written.
 */
export class UserRowSecurity1790201900000 implements MigrationInterface {
  name = 'UserRowSecurity1790201900000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const PERSON = `NULLIF(current_setting('app.current_user_id', true), '')::uuid`;
    const COMPANY = `NULLIF(current_setting('app.current_organization', true), '')::uuid`;

    // ── The people each company has had ──────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE "organization_people" (
        "organization_id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        CONSTRAINT "PK_organization_people" PRIMARY KEY ("organization_id", "user_id"),
        CONSTRAINT "FK_organization_people_organization" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_organization_people_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_organization_people_user" ON "organization_people" ("user_id")`);

    // ── Roles and grants ─────────────────────────────────────────────────────────────────────
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_people_directory') THEN
          CREATE ROLE virtex_people_directory NOLOGIN NOBYPASSRLS;
        END IF;
      END
      $$
    `);
    await queryRunner.query(`GRANT USAGE ON SCHEMA public TO virtex_people_directory`);
    await queryRunner.query(
      `GRANT SELECT ("id", "email", "firstName", "lastName", "preferred_language", "status", "invitationToken", "invitationTokenExpires") ON "users" TO virtex_people_directory`,
    );
    await queryRunner.query(
      `GRANT UPDATE ("status", "is_email_verified", "invitationToken", "invitationTokenExpires", "updated_at") ON "users" TO virtex_people_directory`,
    );
    await queryRunner.query(`GRANT SELECT, INSERT ON "organization_people" TO virtex_people_directory`);
    await queryRunner.query(
      `GRANT SELECT ("id", "organization_id", "user_id", "invited_by_id", "status", "expires_at") ON "organization_invitations" TO virtex_people_directory`,
    );
    // `membership_leave` now deletes the person nobody else has, and `users_join_home` writes the
    // membership of a person's home.
    await queryRunner.query(`GRANT DELETE ON "users" TO virtex_memberships`);
    await queryRunner.query(`GRANT INSERT ("user_id", "organization_id") ON "user_organizations" TO virtex_memberships`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          -- The ledger is the database's to write: the application reads its own company's part of it.
          REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "organization_people" FROM virtex_app;
          GRANT SELECT ON "organization_people" TO virtex_app;
        END IF;
      END
      $$
    `);

    // ── A person's home is one of their companies: the memberships missing today ──────────────
    await queryRunner.query(`
      INSERT INTO "user_organizations" ("user_id", "organization_id")
      SELECT u."id", u."organization_id" FROM "users" AS u WHERE u."organization_id" IS NOT NULL
      ON CONFLICT DO NOTHING
    `);

    // ── The ledger, from what each company's own records say ──────────────────────────────────
    await queryRunner.query(`
      INSERT INTO "organization_people" ("organization_id", "user_id")
      SELECT m."organization_id", m."user_id" FROM "user_organizations" AS m
      ON CONFLICT DO NOTHING
    `);
    // Who acted in the company, and who its records name as author, owner, uploader, approver.
    // Not `organization_invitations.user_id`: an invitee who never answered was never its person.
    const authors: Array<{ from: string; person: string; company?: string }> = [
      { from: `"audit_logs" AS t`, person: `t."user_id"` },
      { from: `"accounts" AS t`, person: `t."blocked_by_user_id"` },
      { from: `"account_history" AS h JOIN "accounts" AS t ON t."id" = h."account_id"`, person: `h."changed_by_user_id"` },
      { from: `"activities" AS t`, person: `t."user_id"` },
      { from: `"cases" AS t`, person: `t."assigned_to_id"` },
      { from: `"customer_portal_accounts" AS t`, person: `t."user_id"` },
      { from: `"customers" AS t`, person: `t."account_owner_id"` },
      { from: `"datasheet_books" AS t`, person: `t."ownerId"` },
      { from: `"journal_entry_attachments" AS t`, person: `t."uploaded_by_user_id"` },
      { from: `"leads" AS t`, person: `t."owner_id"` },
      { from: `"opportunities" AS t`, person: `t."owner_id"` },
      { from: `"quotes" AS t`, person: `t."owner_id"` },
      { from: `"proposed_audit_adjustments" AS t`, person: `t."proposer_id"` },
      {
        from: `"proposed_adjustment_evidence" AS e JOIN "proposed_audit_adjustments" AS t ON t."id" = e."proposed_adjustment_id"`,
        person: `e."uploaded_by_user_id"`,
      },
      { from: `"legal_acceptances" AS t`, person: `t."user_id"` },
      { from: `"notification" AS t`, person: `t."userId"` },
      { from: `"user_navigation_favorites" AS t`, person: `t."user_id"` },
      { from: `"user_workspaces" AS t`, person: `t."user_id"` },
      { from: `"mcp_oauth_codes" AS t`, person: `t."user_id"` },
      { from: `"mcp_oauth_tokens" AS t`, person: `t."user_id"` },
      { from: `"api_keys" AS t`, person: `t."created_by_user_id"` },
      { from: `"api_keys" AS t`, person: `t."revoked_by_user_id"` },
      { from: `"webhook_endpoints" AS t`, person: `t."created_by_user_id"` },
      { from: `"collection_activities" AS t`, person: `t."user_id"` },
      { from: `"purchase_requisitions" AS t`, person: `t."requested_by_user_id"` },
      { from: `"purchase_requisitions" AS t`, person: `t."decided_by_user_id"` },
    ];
    for (const { from, person, company = `t."organization_id"` } of authors) {
      await queryRunner.query(`
        INSERT INTO "organization_people" ("organization_id", "user_id")
        SELECT DISTINCT ${company}, ${person} FROM ${from}
         WHERE ${company} IS NOT NULL AND ${person} IS NOT NULL
           AND EXISTS (SELECT 1 FROM "users" AS u WHERE u."id" = ${person})
           AND EXISTS (SELECT 1 FROM "organizations" AS o WHERE o."id" = ${company})
        ON CONFLICT DO NOTHING
      `);
    }

    // ── The ledger and the home membership, kept by the database ──────────────────────────────
    await queryRunner.query(`
      CREATE FUNCTION public.organization_people_record()
        RETURNS trigger
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        INSERT INTO public.organization_people (organization_id, user_id)
        VALUES (NEW.organization_id, NEW.user_id)
        ON CONFLICT DO NOTHING;
        RETURN NULL;
      END
      $$
    `);
    await queryRunner.query(`ALTER FUNCTION public.organization_people_record() OWNER TO virtex_people_directory`);
    await queryRunner.query(`REVOKE ALL ON FUNCTION public.organization_people_record() FROM PUBLIC`);
    await queryRunner.query(`
      CREATE TRIGGER organization_people_record AFTER INSERT ON "user_organizations"
        FOR EACH ROW EXECUTE FUNCTION public.organization_people_record()
    `);

    await queryRunner.query(`
      CREATE FUNCTION public.user_join_home()
        RETURNS trigger
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        IF NEW.organization_id IS NULL THEN
          RETURN NULL;
        END IF;
        IF TG_OP = 'UPDATE' THEN
          IF NEW.organization_id IS NOT DISTINCT FROM OLD.organization_id THEN
            RETURN NULL;
          END IF;
        END IF;
        INSERT INTO public.user_organizations (user_id, organization_id)
        VALUES (NEW.id, NEW.organization_id)
        ON CONFLICT DO NOTHING;
        RETURN NULL;
      END
      $$
    `);
    await queryRunner.query(`ALTER FUNCTION public.user_join_home() OWNER TO virtex_memberships`);
    await queryRunner.query(`REVOKE ALL ON FUNCTION public.user_join_home() FROM PUBLIC`);
    await queryRunner.query(`
      CREATE TRIGGER users_join_home AFTER INSERT OR UPDATE OF "organization_id" ON "users"
        FOR EACH ROW EXECUTE FUNCTION public.user_join_home()
    `);

    // Invoker's rights on purpose: `current_user` is who is writing the row, and inside
    // `membership_leave` that is its owner.
    await queryRunner.query(`
      CREATE FUNCTION public.user_home_moves_by_leaving()
        RETURNS trigger
        LANGUAGE plpgsql
        SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        IF NEW.organization_id IS NOT NULL
           AND NEW.organization_id IS DISTINCT FROM OLD.organization_id
           AND public.virtex_session_declares_person()
           AND current_user OPERATOR(pg_catalog.<>) 'virtex_memberships' THEN
          RAISE EXCEPTION 'a person''s home company moves only when they leave it (membership_leave), not by an update of their row'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER users_home_moves_by_leaving BEFORE UPDATE OF "organization_id" ON "users"
        FOR EACH ROW EXECUTE FUNCTION public.user_home_moves_by_leaving()
    `);

    // ── Leaving a company: the person goes only when nobody has them ──────────────────────────
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION public.membership_leave(person uuid)
        RETURNS text
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        company uuid := ${COMPANY};
        home uuid;
        next_home uuid;
      BEGIN
        IF company IS NULL THEN
          RAISE EXCEPTION 'membership_leave acts for a company, and none is claimed'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        IF person IS NULL THEN
          RAISE EXCEPTION 'membership_leave needs a person' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        -- The person first: two companies letting them go at once decide one after the other, and
        -- every statement below reads what the other committed.
        SELECT u.organization_id INTO home FROM public.users AS u WHERE u.id = person FOR UPDATE;
        IF NOT FOUND THEN
          RETURN 'not_member';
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
          IF home IS NULL OR home = company THEN
            DELETE FROM public.users AS u WHERE u.id = person;
            RETURN 'gone';
          END IF;
          -- Their home company still has them.
          RETURN 'stays';
        END IF;
        UPDATE public.users AS u SET organization_id = next_home WHERE u.id = person AND u.organization_id = company;
        RETURN 'stays';
      END
      $$
    `);

    // ── Bounded functions of virtex_people_directory ─────────────────────────────────────────
    await queryRunner.query(`
      CREATE FUNCTION public.user_mail_recipient(address text)
        RETURNS TABLE (id uuid, email text, first_name text, preferred_language text)
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
        SELECT u.id, u.email::text, u."firstName"::text, u.preferred_language::text
          FROM public.users AS u
         WHERE u.email = address
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.user_invitation_holder(token_hash text)
        RETURNS TABLE (id uuid, first_name text)
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
        SELECT u.id, u."firstName"::text
          FROM public.users AS u
         WHERE u."invitationToken" = token_hash
           AND u.status = 'PENDING'
           AND u."invitationTokenExpires" > now()
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.user_invitation_redeem(token_hash text)
        RETURNS boolean
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        acting uuid := ${PERSON};
      BEGIN
        IF acting IS NULL THEN
          RAISE EXCEPTION 'an invitation is redeemed as the person it names, and none is claimed'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        UPDATE public.users AS u
           SET status = 'ACTIVE',
               is_email_verified = true,
               "invitationToken" = NULL,
               "invitationTokenExpires" = NULL,
               updated_at = now()
         WHERE u.id = acting
           AND u."invitationToken" = token_hash
           AND u.status = 'PENDING'
           AND u."invitationTokenExpires" > now();
        RETURN FOUND;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.organization_people_names(people uuid[])
        RETURNS TABLE (id uuid, first_name text, last_name text)
        LANGUAGE plpgsql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        company uuid := ${COMPANY};
      BEGIN
        IF company IS NULL THEN
          RAISE EXCEPTION 'organization_people_names names the people of a company, and none is claimed'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        RETURN QUERY
          SELECT u.id, u."firstName"::text, u."lastName"::text
            FROM public.users AS u
           WHERE u.id = ANY (people)
             AND EXISTS (
               SELECT 1 FROM public.organization_people AS p WHERE p.organization_id = company AND p.user_id = u.id
             );
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.invitation_invitees(invitations uuid[])
        RETURNS TABLE (invitation uuid, email text, first_name text, last_name text)
        LANGUAGE plpgsql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        company uuid := ${COMPANY};
      BEGIN
        IF company IS NULL THEN
          RAISE EXCEPTION 'invitation_invitees reads the invitations of a company, and none is claimed'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        RETURN QUERY
          SELECT i.id, u.email::text, u."firstName"::text, u."lastName"::text
            FROM public.organization_invitations AS i
            JOIN public.users AS u ON u.id = i.user_id
           WHERE i.id = ANY (invitations)
             AND i.organization_id = company
             AND i.status = 'PENDING'
             AND i.expires_at > now();
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.invitation_inviters(invitations uuid[])
        RETURNS TABLE (invitation uuid, first_name text, last_name text)
        LANGUAGE plpgsql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        acting uuid := ${PERSON};
      BEGIN
        IF acting IS NULL THEN
          RAISE EXCEPTION 'invitation_inviters reads the invitations of a person, and none is claimed'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        RETURN QUERY
          SELECT i.id, u."firstName"::text, u."lastName"::text
            FROM public.organization_invitations AS i
            JOIN public.users AS u ON u.id = i.invited_by_id
           WHERE i.id = ANY (invitations)
             AND i.user_id = acting
             AND i.status = 'PENDING'
             AND i.expires_at > now();
      END
      $$
    `);
    const directory = [
      'public.user_mail_recipient(text)',
      'public.user_invitation_holder(text)',
      'public.user_invitation_redeem(text)',
      'public.organization_people_names(uuid[])',
      'public.invitation_invitees(uuid[])',
      'public.invitation_inviters(uuid[])',
    ];
    for (const signature of directory) {
      await queryRunner.query(`ALTER FUNCTION ${signature} OWNER TO virtex_people_directory`);
      await queryRunner.query(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC`);
    }
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT EXECUTE ON FUNCTION public.user_mail_recipient(text) TO virtex_app;
          GRANT EXECUTE ON FUNCTION public.user_invitation_holder(text) TO virtex_app;
          GRANT EXECUTE ON FUNCTION public.user_invitation_redeem(text) TO virtex_app;
          GRANT EXECUTE ON FUNCTION public.organization_people_names(uuid[]) TO virtex_app;
          GRANT EXECUTE ON FUNCTION public.invitation_invitees(uuid[]) TO virtex_app;
          GRANT EXECUTE ON FUNCTION public.invitation_inviters(uuid[]) TO virtex_app;
        END IF;
      END
      $$
    `);

    // ── Policies ─────────────────────────────────────────────────────────────────────────────
    await queryRunner.query(`ALTER TABLE "organization_people" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "organization_people" FORCE ROW LEVEL SECURITY`);
    // Named `tenant_isolation`, SELECT only: the name was how the previous version recognised a
    // company's table at boot. RowChangesInTheAuditSchema1790203000000 renames it
    // `organization_people_company_read`.
    await queryRunner.query(`CREATE POLICY tenant_isolation ON "organization_people" FOR SELECT USING ("organization_id" = ${COMPANY})`);
    await queryRunner.query(
      `CREATE POLICY organization_people_directory ON "organization_people" TO virtex_people_directory USING (true) WITH CHECK (true)`,
    );

    await queryRunner.query(
      `CREATE POLICY memberships_home_joins ON "user_organizations" FOR INSERT TO virtex_memberships WITH CHECK (true)`,
    );
    await queryRunner.query(
      `CREATE POLICY invitations_people_directory ON "organization_invitations" FOR SELECT TO virtex_people_directory USING (true)`,
    );

    await queryRunner.query(`ALTER TABLE "users" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "users" FORCE ROW LEVEL SECURITY`);
    const OWN = `"id" = ${PERSON}`;
    const OWN_ACTIVE = `${OWN} AND "status" = 'ACTIVE'`;
    const HOME = `"organization_id" = ${COMPANY}`;
    await queryRunner.query(`CREATE POLICY users_own ON "users" FOR SELECT USING (${OWN})`);
    await queryRunner.query(`CREATE POLICY users_own_changes ON "users" FOR UPDATE USING (${OWN_ACTIVE}) WITH CHECK (${OWN_ACTIVE})`);
    await queryRunner.query(`
      CREATE POLICY users_company_people ON "users" FOR SELECT USING (
        ${HOME}
        OR EXISTS (
          SELECT 1 FROM public.user_organizations AS m
           WHERE m."user_id" = "users"."id" AND m."organization_id" = ${COMPANY}
        )
      )
    `);
    await queryRunner.query(`CREATE POLICY users_company_home_changes ON "users" FOR UPDATE USING (${HOME}) WITH CHECK (${HOME})`);
    await queryRunner.query(`CREATE POLICY users_company_arrivals ON "users" FOR INSERT WITH CHECK (${HOME})`);
    await queryRunner.query(`CREATE POLICY users_memberships ON "users" TO virtex_memberships USING (true) WITH CHECK (true)`);
    await queryRunner.query(`CREATE POLICY users_credentials ON "users" FOR SELECT TO virtex_user_credentials USING (true)`);
    await queryRunner.query(`CREATE POLICY users_people_directory ON "users" TO virtex_people_directory USING (true) WITH CHECK (true)`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_session_registry') THEN
          CREATE POLICY users_session_registry ON "users" FOR SELECT TO virtex_session_registry USING (true);
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          CREATE POLICY previous_version_sessions ON "users" TO virtex_app
            USING (NOT public.virtex_session_declares_person())
            WITH CHECK (NOT public.virtex_session_declares_person());
        END IF;
      END
      $$
    `);
    await queryRunner.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const policy of [
      'previous_version_sessions',
      'users_session_registry',
      'users_people_directory',
      'users_credentials',
      'users_memberships',
      'users_company_arrivals',
      'users_company_home_changes',
      'users_company_people',
      'users_own_changes',
      'users_own',
      'schema_owner',
    ]) {
      await queryRunner.query(`DROP POLICY IF EXISTS ${policy} ON "users"`);
    }
    await queryRunner.query(`ALTER TABLE "users" NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "users" DISABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`DROP POLICY IF EXISTS invitations_people_directory ON "organization_invitations"`);
    await queryRunner.query(`DROP POLICY IF EXISTS memberships_home_joins ON "user_organizations"`);

    await queryRunner.query(`DROP TRIGGER IF EXISTS users_home_moves_by_leaving ON "users"`);
    await queryRunner.query(`DROP TRIGGER IF EXISTS users_join_home ON "users"`);
    await queryRunner.query(`DROP TRIGGER IF EXISTS organization_people_record ON "user_organizations"`);
    for (const signature of [
      'public.invitation_inviters(uuid[])',
      'public.invitation_invitees(uuid[])',
      'public.organization_people_names(uuid[])',
      'public.user_invitation_redeem(text)',
      'public.user_invitation_holder(text)',
      'public.user_mail_recipient(text)',
      'public.user_home_moves_by_leaving()',
      'public.user_join_home()',
      'public.organization_people_record()',
    ]) {
      await queryRunner.query(`DROP FUNCTION IF EXISTS ${signature}`);
    }

    // `membership_leave` as `MembershipRowSecurity1790200600000` left it.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION public.membership_leave(person uuid)
        RETURNS text
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        company uuid := NULLIF(current_setting('app.current_organization', true), '')::uuid;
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

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_memberships') THEN
          REVOKE DELETE ON "users" FROM virtex_memberships;
          REVOKE INSERT ("user_id", "organization_id") ON "user_organizations" FROM virtex_memberships;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_people_directory') THEN
          REVOKE ALL ON "users" FROM virtex_people_directory;
          REVOKE ALL ON "organization_invitations" FROM virtex_people_directory;
          REVOKE USAGE ON SCHEMA public FROM virtex_people_directory;
        END IF;
      END
      $$
    `);
    await queryRunner.query(`DROP TABLE IF EXISTS "organization_people"`);
  }
}
