import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `pending_registrations` gets row-level security, and the application reaches it only through
 * bounded functions keyed by the registration's id (AUDIT-008, 5e-9).
 *
 * ## What was wrong
 *
 * A row is a signup waiting for its payment: the applicant's name, address and phone, the argon2
 * hash of the password they chose, their company's fiscal identity and what they accepted. No
 * company or person of the product owns it yet. The table had no policy and `virtex_app` held
 * SELECT, INSERT, UPDATE and DELETE on it: any request of any company read every applicant's data
 * and password hash, rewrote them or deleted them.
 *
 * Completing a paid signup also decided by reading, not by holding. The Stripe webhook and the
 * browser's confirm call complete the same registration at once, by design. Both read the row
 * without a lock, both saw no company yet, and both created one. The loser failed on the unique
 * fiscal identity and, treating its own failure as the signup's, cancelled and refunded the
 * subscription the winner had just bound to the new company, and told the customer their signup
 * had failed. Measured as `virtex_app` before this migration, 3 times out of 3 (F-16,
 * docs/arquitectura/remediacion/soluciones-fragiles.md).
 *
 * ## The model
 *
 * A registration is reached by its id, an unguessable uuid that only its applicant (the
 * transaction cookie) and the payment provider (the checkout's metadata) hold. Six functions, owned
 * by `virtex_pending_registrations`, which logs in as nobody and does not bypass row-level
 * security:
 *
 *   - `pending_registration_open(applicant, ttl_seconds)`: stores a signup awaiting payment and
 *     returns its id and when it expires. It takes the applicant's fields by name and refuses any
 *     other; the status is always `pending`, and a registration lives between a minute and a week.
 *   - `pending_registration_attach_checkout(registration, checkout_session)`: records the checkout
 *     opened for a registration still awaiting payment.
 *   - `pending_registration_claim(registration)`: the registration, locked until the calling
 *     transaction ends. The materialisation runs inside it, so a second completion waits for the
 *     first and finds its company.
 *   - `pending_registration_complete(registration, organization)`: marks a registration awaiting
 *     payment as completed by the company it produced.
 *   - `pending_registration_fail(registration, reason, subscription)`: records that a paid signup
 *     could not be materialised, and says what the caller has to undo:
 *       - `recorded`, with the applicant's address and first name: the registration was awaiting
 *         payment and is now failed; its charge is to be undone and the applicant told;
 *       - `settled`: the registration was completed, or is gone and its subscription belongs to a
 *         company; nothing is to be undone;
 *       - `already_failed`: its failure was recorded, and undone, before;
 *       - `absent`: there is no registration and no company holds the subscription; a charge with
 *         nothing behind it, to be undone.
 *   - `pending_registrations_purge()`: removes the registrations whose personal data no longer
 *     serves a purpose (awaiting payment and expired; completed more than a day ago) and counts the
 *     failed ones, which are never removed: they are the only record that somebody paid.
 *
 * This version's connections have no policy of their own here: every access goes through them.
 *
 * ## Deployment and recovery
 *
 *   - `up` changes no data: the role and its grants, the functions, RLS enabled and FORCED, the
 *     policies, in the migration's transaction.
 *   - The previous version over this schema (a rollback, docs/operacion/releases-y-reversion.md)
 *     reads and writes the table with its repository and nobody stamped, as its own schema let it.
 *     Its connections do not declare their person (`session-declarations.ts`), so
 *     `previous_version_sessions` admits them, and `virtex_app` keeps its four grants until the
 *     next version drops them with the policy (tools/db/awaiting-removal.json). It keeps its own
 *     race (F-16): it reads a registration without locking it, so while both versions run, two
 *     completions of one signup can still race when the previous version is one of them. This
 *     version on its own does not.
 *   - `down` drops the policies and the functions, revokes the role's grants and disables RLS. No
 *     row is changed either way.
 */
export class PendingRegistrationRowSecurity1790202100000 implements MigrationInterface {
  name = 'PendingRegistrationRowSecurity1790202100000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_pending_registrations') THEN
          CREATE ROLE virtex_pending_registrations NOLOGIN NOBYPASSRLS;
        END IF;
      END
      $$
    `);
    await queryRunner.query(`GRANT USAGE ON SCHEMA public TO virtex_pending_registrations`);
    await queryRunner.query(`GRANT INSERT (${APPLICANT_COLUMNS.map(([column]) => `"${column}"`).join(', ')}, "expires_at") ON "pending_registrations" TO virtex_pending_registrations`);
    await queryRunner.query(
      `GRANT UPDATE ("stripe_session_id", "status", "organization_id", "failure_reason", "orphaned_subscription_id") ON "pending_registrations" TO virtex_pending_registrations`,
    );
    await queryRunner.query(`GRANT SELECT, DELETE ON "pending_registrations" TO virtex_pending_registrations`);
    // Whether a provider's subscription already belongs to a company: a failure is not undone when it does.
    await queryRunner.query(`GRANT USAGE ON SCHEMA control_plane TO virtex_pending_registrations`);
    await queryRunner.query(`GRANT SELECT ("external_subscription_id") ON "control_plane"."subscriptions" TO virtex_pending_registrations`);

    await queryRunner.query(`
      CREATE FUNCTION public.pending_registration_open(applicant jsonb, ttl_seconds integer)
        RETURNS TABLE (id uuid, expires_at timestamptz)
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      #variable_conflict use_column
      DECLARE
        unknown text;
      BEGIN
        IF applicant IS NULL OR jsonb_typeof(applicant) <> 'object' THEN
          RAISE EXCEPTION 'pending_registration_open needs the applicant' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        SELECT string_agg(field, ', ' ORDER BY field) INTO unknown
          FROM jsonb_object_keys(applicant) AS field
         WHERE field <> ALL (ARRAY[${APPLICANT_COLUMNS.map(([, field]) => `'${field}'`).join(', ')}]);
        IF unknown IS NOT NULL THEN
          RAISE EXCEPTION 'pending_registration_open does not take %', unknown USING ERRCODE = 'invalid_parameter_value';
        END IF;
        IF ttl_seconds IS NULL OR ttl_seconds NOT BETWEEN 60 AND 604800 THEN
          RAISE EXCEPTION 'pending_registration_open keeps an applicant between a minute and a week' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        RETURN QUERY
          INSERT INTO public.pending_registrations AS p (${APPLICANT_COLUMNS.map(([column]) => `"${column}"`).join(', ')}, "expires_at")
          VALUES (${APPLICANT_COLUMNS.map(([, field, cast]) => applicantValue(field, cast)).join(', ')}, now() + make_interval(secs => ttl_seconds))
          RETURNING p.id, p.expires_at;
      END
      $$
    `);

    await queryRunner.query(`
      CREATE FUNCTION public.pending_registration_attach_checkout(registration uuid, checkout_session text)
        RETURNS void
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        IF checkout_session IS NULL OR checkout_session = '' THEN
          RAISE EXCEPTION 'pending_registration_attach_checkout needs the checkout session' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        UPDATE public.pending_registrations SET "stripe_session_id" = checkout_session
         WHERE "id" = registration AND "status" = 'pending';
        IF NOT FOUND THEN
          RAISE EXCEPTION 'pending_registration_attach_checkout found no registration % awaiting payment', registration
            USING ERRCODE = 'no_data_found';
        END IF;
      END
      $$
    `);

    await queryRunner.query(`
      CREATE FUNCTION public.pending_registration_claim(registration uuid)
        RETURNS TABLE (
          id uuid, email text, first_name text, last_name text, phone text, phone_verified boolean,
          password_hash text, organization_name text, tax_id text, taxpayer_kind text, fiscal_profile jsonb,
          fiscal_region_id text, industry text, company_size text, address text, city text, state text,
          postal_code text, country_code text, plan_slug text, terms_version text, privacy_version text,
          terms_accepted_at timestamptz, terms_accepted_ip text, terms_accepted_user_agent text,
          status text, organization_id uuid, expires_at timestamptz
        )
        LANGUAGE sql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
        SELECT p."id", p."email", p."firstName", p."lastName", p."phone", p."phone_verified",
               p."password_hash", p."organization_name", p."tax_id", p."taxpayer_kind", p."fiscal_profile",
               p."fiscal_region_id", p."industry", p."company_size", p."address", p."city", p."state",
               p."postal_code", p."country_code", p."plan_slug", p."terms_version", p."privacy_version",
               p."terms_accepted_at", p."terms_accepted_ip", p."terms_accepted_user_agent",
               p."status", p."organization_id", p."expires_at"
          FROM public.pending_registrations p
         WHERE p."id" = registration
           FOR UPDATE
      $$
    `);

    await queryRunner.query(`
      CREATE FUNCTION public.pending_registration_complete(registration uuid, organization uuid)
        RETURNS void
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        IF organization IS NULL THEN
          RAISE EXCEPTION 'pending_registration_complete needs the company the registration produced' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        UPDATE public.pending_registrations SET "status" = 'completed', "organization_id" = organization
         WHERE "id" = registration AND "status" = 'pending';
        IF NOT FOUND THEN
          RAISE EXCEPTION 'pending_registration_complete found no registration % awaiting payment', registration
            USING ERRCODE = 'no_data_found';
        END IF;
      END
      $$
    `);

    await queryRunner.query(`
      CREATE FUNCTION public.pending_registration_fail(registration uuid, reason text, subscription text)
        RETURNS TABLE (outcome text, email text, first_name text)
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        current_status text;
      BEGIN
        SELECT p."status" INTO current_status FROM public.pending_registrations p WHERE p."id" = registration FOR UPDATE;
        IF NOT FOUND THEN
          IF subscription IS NOT NULL
             AND EXISTS (SELECT 1 FROM control_plane.subscriptions s WHERE s."external_subscription_id" = subscription) THEN
            RETURN QUERY SELECT 'settled'::text, NULL::text, NULL::text;
          ELSE
            RETURN QUERY SELECT 'absent'::text, NULL::text, NULL::text;
          END IF;
          RETURN;
        END IF;
        IF current_status = 'completed' THEN
          RETURN QUERY SELECT 'settled'::text, NULL::text, NULL::text;
          RETURN;
        END IF;
        IF current_status = 'failed' THEN
          RETURN QUERY SELECT 'already_failed'::text, NULL::text, NULL::text;
          RETURN;
        END IF;
        RETURN QUERY
          UPDATE public.pending_registrations p
             SET "status" = 'failed', "failure_reason" = left(reason, 500), "orphaned_subscription_id" = subscription
           WHERE p."id" = registration
          RETURNING 'recorded'::text, p."email"::text, p."firstName"::text;
      END
      $$
    `);

    // A completed registration survives a day: the webhook and the browser race, and the loser must
    // still find it to sign the customer in. `created_at` is a timestamp without time zone written
    // by `now()` in the session's zone; `localtimestamp` is its counterpart.
    await queryRunner.query(`
      CREATE FUNCTION public.pending_registrations_purge()
        RETURNS TABLE (abandoned integer, settled integer, stranded integer)
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        DELETE FROM public.pending_registrations WHERE "status" = 'pending' AND "expires_at" < now();
        GET DIAGNOSTICS abandoned = ROW_COUNT;
        DELETE FROM public.pending_registrations WHERE "status" = 'completed' AND "created_at" < localtimestamp - interval '1 day';
        GET DIAGNOSTICS settled = ROW_COUNT;
        SELECT count(*)::integer INTO stranded FROM public.pending_registrations WHERE "status" = 'failed';
        RETURN NEXT;
      END
      $$
    `);

    for (const signature of FUNCTIONS) {
      await queryRunner.query(`ALTER FUNCTION ${signature} OWNER TO virtex_pending_registrations`);
      await queryRunner.query(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC`);
    }
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          ${FUNCTIONS.map((signature) => `GRANT EXECUTE ON FUNCTION ${signature} TO virtex_app;`).join('\n          ')}
        END IF;
      END
      $$
    `);

    await queryRunner.query(`ALTER TABLE "pending_registrations" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "pending_registrations" FORCE ROW LEVEL SECURITY`);
    // The functions above, each bounded by the registration it names; they write only the statuses
    // a registration goes through.
    await queryRunner.query(
      `CREATE POLICY pending_registrations_steward ON "pending_registrations" TO virtex_pending_registrations
         USING (true) WITH CHECK ("status" IN ('pending', 'completed', 'failed'))`,
    );
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          CREATE POLICY previous_version_sessions ON "pending_registrations" TO virtex_app
            USING (NOT public.virtex_session_declares_person())
            WITH CHECK (NOT public.virtex_session_declares_person());
        END IF;
      END
      $$
    `);
    await queryRunner.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const policy of ['previous_version_sessions', 'pending_registrations_steward', 'schema_owner']) {
      await queryRunner.query(`DROP POLICY IF EXISTS ${policy} ON "pending_registrations"`);
    }
    await queryRunner.query(`ALTER TABLE "pending_registrations" NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "pending_registrations" DISABLE ROW LEVEL SECURITY`);
    for (const signature of FUNCTIONS) {
      await queryRunner.query(`DROP FUNCTION IF EXISTS ${signature}`);
    }
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_pending_registrations') THEN
          REVOKE ALL ON "pending_registrations" FROM virtex_pending_registrations;
          REVOKE ALL ON "control_plane"."subscriptions" FROM virtex_pending_registrations;
          REVOKE USAGE ON SCHEMA control_plane FROM virtex_pending_registrations;
          REVOKE USAGE ON SCHEMA public FROM virtex_pending_registrations;
        END IF;
      END
      $$
    `);
  }
}

const FUNCTIONS = [
  'public.pending_registration_open(jsonb, integer)',
  'public.pending_registration_attach_checkout(uuid, text)',
  'public.pending_registration_claim(uuid)',
  'public.pending_registration_complete(uuid, uuid)',
  'public.pending_registration_fail(uuid, text, text)',
  'public.pending_registrations_purge()',
];

/**
 * The applicant's fields: the column, the name `pending_registration_open` takes it by (the
 * entity's property), and its type when it is not text.
 */
const APPLICANT_COLUMNS: ReadonlyArray<readonly [column: string, field: string, cast?: 'boolean' | 'jsonb' | 'timestamptz']> = [
  ['email', 'email'],
  ['firstName', 'firstName'],
  ['lastName', 'lastName'],
  ['phone', 'phone'],
  ['phone_verified', 'phoneVerified', 'boolean'],
  ['password_hash', 'passwordHash'],
  ['organization_name', 'organizationName'],
  ['tax_id', 'taxId'],
  ['taxpayer_kind', 'taxpayerKind'],
  ['fiscal_profile', 'fiscalProfile', 'jsonb'],
  ['fiscal_region_id', 'fiscalRegionId'],
  ['industry', 'industry'],
  ['company_size', 'companySize'],
  ['address', 'address'],
  ['city', 'city'],
  ['state', 'state'],
  ['postal_code', 'postalCode'],
  ['country_code', 'countryCode'],
  ['plan_slug', 'planSlug'],
  ['terms_version', 'termsVersion'],
  ['privacy_version', 'privacyVersion'],
  ['terms_accepted_at', 'termsAcceptedAt', 'timestamptz'],
  ['terms_accepted_ip', 'termsAcceptedIp'],
  ['terms_accepted_user_agent', 'termsAcceptedUserAgent'],
];

/** The applicant's field as its column takes it; a JSON `null` is no value. */
function applicantValue(field: string, cast?: 'boolean' | 'jsonb' | 'timestamptz'): string {
  if (cast === 'jsonb') return `NULLIF(applicant -> '${field}', 'null'::jsonb)`;
  if (cast === 'boolean') return `coalesce((applicant ->> '${field}')::boolean, false)`;
  if (cast === 'timestamptz') return `(applicant ->> '${field}')::timestamptz`;
  return `applicant ->> '${field}'`;
}
