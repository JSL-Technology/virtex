import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A signup awaiting its payment names its market once: its country, a reference to the catalogue
 * (L-9, with `CompanyCountryIsOneFact1790203700000`).
 *
 * `pending_registrations` kept the applicant's country twice, as the company did: `country_code`,
 * nullable, and `fiscal_region_id`, the catalogue row of that country, copied from the client's
 * form — which the server «deliberately ignores» and re-derived — and handed to the company it
 * becomes. The company no longer stores a region, so the copy has no reader; and a pending row with
 * no country is a company that cannot be created.
 *
 * So `country_code` is NOT NULL and a foreign key to `fiscal_regions("countryCode")`, and
 * `fiscal_region_id` goes, from the table, from the fields `pending_registration_open` takes, and
 * from what `pending_registration_claim` returns (`PendingRegistrationRowSecurity1790202100000`).
 * The two functions are written here as they were there, less that field: `open` keeps its
 * signature and is replaced in place; `claim` returns another row, so it is dropped and created,
 * with the owner and the grants it had.
 *
 * The migration STOPS, changing nothing, on a signup with no country or one the catalogue does not
 * register. `down` puts the column back, filled from the country, with the functions and the grant
 * as they were, and lets the country be null again.
 */
export class PendingRegistrationNamesItsMarket1790203710000 implements MigrationInterface {
  name = 'PendingRegistrationNamesItsMarket1790203710000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      UPDATE "pending_registrations"
         SET "country_code" = nullif(upper(btrim("country_code")), '')
       WHERE "country_code" IS DISTINCT FROM nullif(upper(btrim("country_code")), '')
    `);
    const refusals: string[] = [];
    const [{ missing }] = await q.query(`SELECT count(*)::int AS "missing" FROM "pending_registrations" WHERE "country_code" IS NULL`);
    if (missing > 0) refusals.push(`${missing} with no country`);
    const unknown: Array<{ country: string; n: number }> = await q.query(`
      SELECT p."country_code" AS "country", count(*)::int AS "n"
        FROM "pending_registrations" p
       WHERE p."country_code" IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM "fiscal_regions" r WHERE r."countryCode" = p."country_code")
       GROUP BY p."country_code" ORDER BY p."country_code"
    `);
    for (const { country, n } of unknown) refusals.push(`${n} in «${country}», which no fiscal region registers`);
    if (refusals.length > 0) {
      throw new Error(
        `PendingRegistrationNamesItsMarket: signups that name no market: ${refusals.join('; ')}. ` +
          'Purge or correct each (`pending_registrations_purge()` removes the expired), then run the migration again.',
      );
    }

    await q.query(`
      ALTER TABLE "pending_registrations"
        ADD CONSTRAINT "FK_pending_registrations_country" FOREIGN KEY ("country_code")
        REFERENCES "fiscal_regions"("countryCode") ON DELETE RESTRICT NOT VALID
    `);
    await q.query(`ALTER TABLE "pending_registrations" VALIDATE CONSTRAINT "FK_pending_registrations_country"`);
    await q.query(`ALTER TABLE "pending_registrations" ALTER COLUMN "country_code" SET NOT NULL`);

    await q.query(openFunction(APPLICANT_COLUMNS));
    await q.query(`DROP FUNCTION public.pending_registration_claim(uuid)`);
    await q.query(claimFunction(false));
    await restoreClaimAccess(q);
    await q.query(`ALTER TABLE "pending_registrations" DROP COLUMN "fiscal_region_id"`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "pending_registrations" ADD COLUMN "fiscal_region_id" character varying`);
    await q.query(`
      UPDATE "pending_registrations" p
         SET "fiscal_region_id" = r."id"::text
        FROM "fiscal_regions" r
       WHERE r."countryCode" = p."country_code"
    `);
    await q.query(`GRANT INSERT ("fiscal_region_id") ON "pending_registrations" TO virtex_pending_registrations`);
    await q.query(openFunction(APPLICANT_COLUMNS_WITH_REGION));
    await q.query(`DROP FUNCTION public.pending_registration_claim(uuid)`);
    await q.query(claimFunction(true));
    await restoreClaimAccess(q);
    await q.query(`ALTER TABLE "pending_registrations" ALTER COLUMN "country_code" DROP NOT NULL`);
    await q.query(`ALTER TABLE "pending_registrations" DROP CONSTRAINT "FK_pending_registrations_country"`);
  }
}

/** Owned by the role whose grants it acts with, run by the application and nobody else. */
async function restoreClaimAccess(q: QueryRunner): Promise<void> {
  const signature = 'public.pending_registration_claim(uuid)';
  await q.query(`ALTER FUNCTION ${signature} OWNER TO virtex_pending_registrations`);
  await q.query(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC`);
  await q.query(`
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
        GRANT EXECUTE ON FUNCTION ${signature} TO virtex_app;
      END IF;
    END
    $$
  `);
}

type ApplicantColumn = readonly [column: string, field: string, cast?: 'boolean' | 'jsonb' | 'timestamptz'];

/**
 * The applicant's fields: the column, the name `pending_registration_open` takes it by (the
 * entity's property), and its type when it is not text. As `PendingRegistrationRowSecurity` lists
 * them, less `fiscal_region_id`.
 */
const APPLICANT_COLUMNS: ReadonlyArray<ApplicantColumn> = [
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

/** The list as it was, for `down`: the region in its place, after the fiscal profile. */
const APPLICANT_COLUMNS_WITH_REGION: ReadonlyArray<ApplicantColumn> = [
  ...APPLICANT_COLUMNS.slice(0, 10),
  ['fiscal_region_id', 'fiscalRegionId'],
  ...APPLICANT_COLUMNS.slice(10),
];

/** The applicant's field as its column takes it; a JSON `null` is no value. */
function applicantValue(field: string, cast?: 'boolean' | 'jsonb' | 'timestamptz'): string {
  if (cast === 'jsonb') return `NULLIF(applicant -> '${field}', 'null'::jsonb)`;
  if (cast === 'boolean') return `coalesce((applicant ->> '${field}')::boolean, false)`;
  if (cast === 'timestamptz') return `(applicant ->> '${field}')::timestamptz`;
  return `applicant ->> '${field}'`;
}

function openFunction(columns: ReadonlyArray<ApplicantColumn>): string {
  return `
      CREATE OR REPLACE FUNCTION public.pending_registration_open(applicant jsonb, ttl_seconds integer)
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
         WHERE field <> ALL (ARRAY[${columns.map(([, field]) => `'${field}'`).join(', ')}]);
        IF unknown IS NOT NULL THEN
          RAISE EXCEPTION 'pending_registration_open does not take %', unknown USING ERRCODE = 'invalid_parameter_value';
        END IF;
        IF ttl_seconds IS NULL OR ttl_seconds NOT BETWEEN 60 AND 604800 THEN
          RAISE EXCEPTION 'pending_registration_open keeps an applicant between a minute and a week' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        RETURN QUERY
          INSERT INTO public.pending_registrations AS p (${columns.map(([column]) => `"${column}"`).join(', ')}, "expires_at")
          VALUES (${columns.map(([, field, cast]) => applicantValue(field, cast)).join(', ')}, now() + make_interval(secs => ttl_seconds))
          RETURNING p.id, p.expires_at;
      END
      $$
    `;
}

function claimFunction(withRegion: boolean): string {
  return `
      CREATE FUNCTION public.pending_registration_claim(registration uuid)
        RETURNS TABLE (
          id uuid, email text, first_name text, last_name text, phone text, phone_verified boolean,
          password_hash text, organization_name text, tax_id text, taxpayer_kind text, fiscal_profile jsonb,
          ${withRegion ? 'fiscal_region_id text, ' : ''}industry text, company_size text, address text, city text, state text,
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
               ${withRegion ? 'p."fiscal_region_id", ' : ''}p."industry", p."company_size", p."address", p."city", p."state",
               p."postal_code", p."country_code", p."plan_slug", p."terms_version", p."privacy_version",
               p."terms_accepted_at", p."terms_accepted_ip", p."terms_accepted_user_agent",
               p."status", p."organization_id", p."expires_at"
          FROM public.pending_registrations p
         WHERE p."id" = registration
           FOR UPDATE
      $$
    `;
}
