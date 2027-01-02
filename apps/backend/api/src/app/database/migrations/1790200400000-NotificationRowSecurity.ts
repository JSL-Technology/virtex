import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `notification` gets row-level security of its own (AUDIT-008).
 *
 * ## What was wrong
 *
 * A notice belongs to the person it is addressed to (`userId`), who may work in several companies,
 * so the table was classified CROSS_TENANT and had no policy at all. Every request of every company
 * could read every person's notices — an approval waiting on someone, a budget overrun, an overdue
 * receivables digest with amounts — and write notices into anyone's bell. What kept them apart was a
 * `WHERE "userId" = …` in the service.
 *
 * ## The policies
 *
 *   - `notification_recipient_reads` (SELECT) and `notification_recipient_updates` (UPDATE): the
 *     person's own notices (`app.current_user_id`, ADR-0043), those of the company they are acting
 *     in and those of no company. Another company's notices of the same person stay hidden while
 *     they act elsewhere, as the bell already showed them; another person's, always.
 *   - `notification_company_sends` (INSERT): a notice about the company the connection acts for,
 *     to anyone — a job or a listener tells the company's members of something of the company.
 *   - `notification_own_notices` (INSERT): a notice of no company, only to oneself.
 *   - No DELETE policy: the application deletes no notice. A company's go with it, by cascade.
 *
 * ## What a company does with its notices as a whole: two bounded functions
 *
 * Two operations act on notices of OTHER people of the same company, and the policies above would
 * hide those rows from them:
 *
 *   - `notification_settle_link(link, title_key, body_key)`: every notice of the current company
 *     that points at `link` is marked read — and, with keys, re-keyed to say it no longer needs an
 *     answer. A task decided by one approver stops asking the others.
 *   - `notification_last_sent(title_key)`: the date of the company's last notice with that key, so
 *     a daily digest counts only what is new since it last went out. A date, never a notice.
 *
 * Both are SECURITY DEFINER functions owned by `virtex_company_notices`, a role that logs in as
 * nobody, holds SELECT and UPDATE (`read`, `title_key`, `body_key`) on this table and nothing else,
 * and whose own policies admit only rows of the company in `app.current_organization`: neither
 * function can reach another company's notices even with a defect, and with no company claimed
 * both refuse.
 *
 * ## Deployment and recovery
 *
 *   - `up` changes no data: it creates the role if it does not exist, the functions and the
 *     policies, and enables and FORCES row-level security, in the migration's transaction.
 *   - This version inserts notices without reading them back (`INSERT` with no `RETURNING`: the
 *     company sending a notice may not read the recipient's row) and calls the two functions.
 *   - The previous version over this schema (a rollback, docs/operacion/releases-y-reversion.md):
 *     its connections do not declare their person (`session-declarations.ts`), so
 *     `previous_version_sessions` gives them what their own schema did on this table, which had no
 *     row-level security. Without it its inbox was empty, its jobs could not send a notice (their
 *     `RETURNING` was refused) and it settled only the caller's own. This version's connections
 *     always declare it, and `TenantIsolationCheck` refuses to start without the declaration: the
 *     policy opens nothing to them. The next version drops it (tools/db/awaiting-removal.json).
 *   - `down` drops the policies and the functions, revokes the role's grants and disables row-level
 *     security: the table is exactly as before and no row is lost. The role stays, as the other
 *     function owners do. A bad release is undone by starting the previous image over this schema,
 *     not by reverting this migration (docs/operacion/releases-y-reversion.md).
 */
export class NotificationRowSecurity1790200400000 implements MigrationInterface {
  name = 'NotificationRowSecurity1790200400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const COMPANY = `NULLIF(current_setting('app.current_organization', true), '')::uuid`;
    const PERSON = `NULLIF(current_setting('app.current_user_id', true), '')::uuid`;

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_company_notices') THEN
          CREATE ROLE virtex_company_notices NOLOGIN NOBYPASSRLS;
        END IF;
      END
      $$
    `);
    await queryRunner.query(`GRANT USAGE ON SCHEMA public TO virtex_company_notices`);
    await queryRunner.query(`GRANT SELECT, UPDATE ("read", "title_key", "body_key") ON "notification" TO virtex_company_notices`);

    await queryRunner.query(`
      CREATE FUNCTION public.notification_settle_link(link text, title_key text DEFAULT NULL, body_key text DEFAULT NULL)
        RETURNS integer
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        company uuid := ${COMPANY};
        settled integer;
      BEGIN
        IF company IS NULL THEN
          RAISE EXCEPTION 'notification_settle_link acts for a company, and none is claimed'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        IF link IS NULL OR (title_key IS NULL) <> (body_key IS NULL) THEN
          RAISE EXCEPTION 'notification_settle_link needs a link, and both keys or neither'
            USING ERRCODE = 'invalid_parameter_value';
        END IF;
        IF title_key IS NULL THEN
          UPDATE public.notification AS n SET "read" = true
           WHERE n.organization_id = company AND n.link = notification_settle_link.link AND NOT n."read";
        ELSE
          UPDATE public.notification AS n
             SET "read" = true,
                 title_key = notification_settle_link.title_key,
                 body_key = notification_settle_link.body_key
           WHERE n.organization_id = company AND n.link = notification_settle_link.link;
        END IF;
        GET DIAGNOSTICS settled = ROW_COUNT;
        RETURN settled;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.notification_last_sent(title_key text)
        RETURNS date
        LANGUAGE plpgsql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        company uuid := ${COMPANY};
      BEGIN
        IF company IS NULL THEN
          RAISE EXCEPTION 'notification_last_sent acts for a company, and none is claimed'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        RETURN (SELECT max(n."createdAt")::date FROM public.notification AS n
                 WHERE n.organization_id = company AND n.title_key = notification_last_sent.title_key);
      END
      $$
    `);
    for (const fn of ['notification_settle_link(text, text, text)', 'notification_last_sent(text)']) {
      await queryRunner.query(`ALTER FUNCTION public.${fn} OWNER TO virtex_company_notices`);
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

    await queryRunner.query(`ALTER TABLE "notification" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "notification" FORCE ROW LEVEL SECURITY`);
    const RECIPIENT = `"userId" = ${PERSON} AND ("organization_id" IS NULL OR "organization_id" = ${COMPANY})`;
    await queryRunner.query(`CREATE POLICY notification_recipient_reads ON "notification" FOR SELECT USING (${RECIPIENT})`);
    await queryRunner.query(`
      CREATE POLICY notification_recipient_updates ON "notification" FOR UPDATE
        USING (${RECIPIENT}) WITH CHECK (${RECIPIENT})
    `);
    await queryRunner.query(`
      CREATE POLICY notification_company_sends ON "notification" FOR INSERT
        WITH CHECK ("organization_id" = ${COMPANY})
    `);
    await queryRunner.query(`
      CREATE POLICY notification_own_notices ON "notification" FOR INSERT
        WITH CHECK ("organization_id" IS NULL AND "userId" = ${PERSON})
    `);
    await queryRunner.query(`
      CREATE POLICY notification_company_reads ON "notification" FOR SELECT TO virtex_company_notices
        USING ("organization_id" = ${COMPANY})
    `);
    await queryRunner.query(`
      CREATE POLICY notification_company_settles ON "notification" FOR UPDATE TO virtex_company_notices
        USING ("organization_id" = ${COMPANY}) WITH CHECK ("organization_id" = ${COMPANY})
    `);
    // The previous version, while it may still run over this schema: what its own schema let it do
    // on this table, which had no row-level security. Only to its connections, which do not declare
    // their person; this version's always do, and none of its rows open to them by this.
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          CREATE POLICY previous_version_sessions ON "notification" TO virtex_app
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
    await queryRunner.query(`DROP POLICY IF EXISTS previous_version_sessions ON "notification"`);
    for (const policy of [
      'notification_company_settles',
      'notification_company_reads',
      'notification_own_notices',
      'notification_company_sends',
      'notification_recipient_updates',
      'notification_recipient_reads',
    ]) {
      await queryRunner.query(`DROP POLICY IF EXISTS ${policy} ON "notification"`);
    }
    await queryRunner.query(`ALTER TABLE "notification" NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "notification" DISABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`DROP POLICY IF EXISTS schema_owner ON "notification"`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.notification_last_sent(text)`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.notification_settle_link(text, text, text)`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_company_notices') THEN
          REVOKE ALL ON "notification" FROM virtex_company_notices;
        END IF;
      END
      $$
    `);
  }
}
