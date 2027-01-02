import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Every stored address follows the model of its country (F-53a): the parts of the street line its
 * market states apart, its locality by the authority's code, its division in the market's codes.
 *
 * ## What was wrong
 *
 * At `7eeb6cd0` an address was five lines of text, and each door read them its own way:
 *   - the NF-e wrote the emitter's bairro from its city and no number at all (`nfe.builder.ts:219-249`),
 *     named the municipality by a setting nobody checked, and wrote the buyer's `UF` as typed;
 *   - a customer's country was any text (`create-customer.dto.ts`, `IsString IsNotEmpty`), so the
 *     document kept a country only where the text happened to be a code (`buyer-snapshot.ts`,
 *     `isoCountry`), and its division was never checked against its country's;
 *   - the company's profile edit checked the division but not the postal code signup requires.
 *
 * ## What changes
 *
 *   - `organizations`, `customers`, `invoices` (the buyer as frozen) and `pending_registrations`
 *     gain the number, complement and district of the street line and the locality's code.
 *   - Each table holds its address to its country's model: a part only where the market declares it,
 *     a locality's code only where the market has a catalogue, in its shape and within the division
 *     the address states (`CHK_*_address_market`); the division one of the market's codes where it
 *     codes them (`CHK_*_division_coded`). A customer's country is a two-letter code.
 *   - `pending_registration_open` takes the new lines and `pending_registration_claim` returns them,
 *     as `PendingRegistrationNamesItsMarket1790203710000` wrote them, with the grant to insert them.
 *
 * The expressions are the markets' declarations of this day, written here as literals: the entities
 * build them from the registry (`shared/database/address-checks.ts`), and
 * `addresses-by-market.integration.spec.ts` checks in PostgreSQL that the constraints in force
 * accept exactly what the markets declare.
 *
 * ## Deploy and recovery
 *
 *   - Up brings a customer's country to capitals and a division of a coded market to its code where
 *     it is the code in other letters. It then STOPS, changing nothing, naming each customer or
 *     document whose country is not a two-letter code or whose division is not one of its market's:
 *     the remedy is to correct each as the customer form would, and run it again.
 *   - The new columns are empty: no address states a part or a locality's code before this version.
 *   - Down removes the constraints, the columns and the functions' new fields, as they were. What
 *     the new lines held is lost with them; the previous version has nowhere to keep it.
 */
export class AddressesStateTheirParts1790204500000 implements MigrationInterface {
  name = 'AddressesStateTheirParts1790204500000';

  public async up(q: QueryRunner): Promise<void> {
    // What would not hold, judged on the values as they will be stored and named as they were
    // written: nothing is changed unless every address can be.
    const refusals: string[] = [];
    const countries: Array<{ id: string; country: string }> = await q.query(
      `SELECT id::text AS "id", "country" FROM "customers" WHERE ${CUSTOMER_COUNTRY} !~ '^[A-Z]{2}$' ORDER BY id`,
    );
    for (const { id, country } of countries)
      refusals.push(
        `customer ${id}: country «${country}» is not an ISO 3166-1 code`,
      );
    for (const table of TABLES) {
      const stored = storedColumns(table);
      const rows: Array<{ id: string; country: string; state: string }> =
        await q.query(`
        SELECT id::text AS "id", ${table.columns.country} AS "country", ${table.columns.state} AS "state"
          FROM "${table.name}"
         WHERE NOT (${divisionCheck(stored)})
           AND NOT (${divisionCheck({ ...stored, state: `upper(btrim(${table.columns.state}))` })})
         ORDER BY id
      `);
      for (const row of rows)
        refusals.push(
          `${table.label} ${row.id}: «${row.state}» is not a division of ${row.country}`,
        );
    }
    if (refusals.length > 0) {
      throw new Error(
        `AddressesStateTheirParts: addresses that do not hold to their country's model: ${refusals.join('; ')}. ` +
          'Correct each to a division of its market and a two-letter country, then run the migration again.',
      );
    }

    await q.query(`
      UPDATE "customers" SET "country" = ${CUSTOMER_COUNTRY}
       WHERE "country" IS DISTINCT FROM ${CUSTOMER_COUNTRY}
    `);
    for (const table of TABLES) {
      const { state } = table.columns;
      await q.query(`
        UPDATE "${table.name}" SET ${state} = upper(btrim(${state}))
         WHERE ${state} IS NOT NULL
           AND upper(btrim(${state})) <> ${state}
           -- Only where the market codes its divisions: elsewhere the division is text, as written.
           AND ${table.columns.country} IN (${quoted(Object.keys(DIVISIONS))})
           AND (${divisionCheck({ ...table.columns, state: `upper(btrim(${state}))` })})
      `);
    }

    for (const table of [...TABLES, PENDING]) {
      await q.query(`
        ALTER TABLE "${table.name}"
          ADD COLUMN ${table.columns.parts.number} character varying(60),
          ADD COLUMN ${table.columns.parts.complement} character varying(60),
          ADD COLUMN ${table.columns.parts.district} character varying(60),
          ADD COLUMN ${table.columns.localityCode} character varying(12)
      `);
    }
    for (const table of TABLES) {
      await q.query(
        `ALTER TABLE "${table.name}" ADD CONSTRAINT "${table.market}" CHECK (${marketCheck(table.columns)})`,
      );
      await q.query(
        `ALTER TABLE "${table.name}" ADD CONSTRAINT "${table.division}" CHECK (${divisionCheck(table.columns)})`,
      );
    }
    await q.query(
      `ALTER TABLE "customers" ADD CONSTRAINT "CHK_customers_country_iso" CHECK ("country" IS NULL OR "country" ~ '^[A-Z]{2}$')`,
    );

    await q.query(
      `GRANT INSERT ("address_number", "address_complement", "address_district", "locality_code") ON "pending_registrations" TO virtex_pending_registrations`,
    );
    await q.query(openFunction(APPLICANT_COLUMNS));
    await q.query(`DROP FUNCTION public.pending_registration_claim(uuid)`);
    await q.query(claimFunction(true));
    await restoreClaimAccess(q);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(openFunction(PREVIOUS_APPLICANT_COLUMNS));
    await q.query(`DROP FUNCTION public.pending_registration_claim(uuid)`);
    await q.query(claimFunction(false));
    await restoreClaimAccess(q);
    await q.query(
      `ALTER TABLE "customers" DROP CONSTRAINT "CHK_customers_country_iso"`,
    );
    for (const table of TABLES) {
      await q.query(
        `ALTER TABLE "${table.name}" DROP CONSTRAINT "${table.division}"`,
      );
      await q.query(
        `ALTER TABLE "${table.name}" DROP CONSTRAINT "${table.market}"`,
      );
    }
    for (const table of [...TABLES, PENDING]) {
      await q.query(`
        ALTER TABLE "${table.name}"
          DROP COLUMN ${table.columns.localityCode},
          DROP COLUMN ${table.columns.parts.district},
          DROP COLUMN ${table.columns.parts.complement},
          DROP COLUMN ${table.columns.parts.number}
      `);
    }
  }
}

interface AddressColumns {
  country: string;
  state: string;
  parts: { number: string; complement: string; district: string };
  localityCode: string;
}

interface AddressTable {
  name: string;
  label: string;
  market: string;
  division: string;
  columns: AddressColumns;
}

const TABLES: readonly AddressTable[] = [
  {
    name: 'organizations',
    label: 'company',
    market: 'CHK_organizations_address_market',
    division: 'CHK_organizations_division_coded',
    columns: {
      country: '"country"',
      state: '"state"',
      parts: {
        number: '"address_number"',
        complement: '"address_complement"',
        district: '"address_district"',
      },
      localityCode: '"locality_code"',
    },
  },
  {
    name: 'customers',
    label: 'customer',
    market: 'CHK_customers_address_market',
    division: 'CHK_customers_division_coded',
    columns: {
      country: '"country"',
      state: '"stateOrProvince"',
      parts: {
        number: '"address_number"',
        complement: '"address_complement"',
        district: '"address_district"',
      },
      localityCode: '"locality_code"',
    },
  },
  {
    name: 'invoices',
    label: 'document',
    market: 'CHK_invoices_customer_address_market',
    division: 'CHK_invoices_customer_division_coded',
    columns: {
      country: '"customer_country"',
      state: '"customer_state_or_province"',
      parts: {
        number: '"customer_address_number"',
        complement: '"customer_address_complement"',
        district: '"customer_address_district"',
      },
      localityCode: '"customer_locality_code"',
    },
  },
];

/** A customer's country as this migration stores it: its code in capitals, or none. */
const CUSTOMER_COUNTRY = `nullif(upper(btrim("country")), '')`;

/** The table's address columns, with the country as this migration stores it. */
function storedColumns(table: AddressTable): AddressColumns {
  return table.name === 'customers'
    ? { ...table.columns, country: CUSTOMER_COUNTRY }
    : table.columns;
}

/** The signup's address, kept until its payment confirms it: judged by the strategy, not by a CHECK. */
const PENDING = {
  name: 'pending_registrations',
  columns: {
    parts: {
      number: '"address_number"',
      complement: '"address_complement"',
      district: '"address_district"',
    },
    localityCode: '"locality_code"',
  },
} as const;

/** The markets that declare each part of the street line, this day. */
const PART_MARKETS = {
  number: ['BR'],
  complement: ['BR'],
  district: ['BR'],
} as const;

/** The markets with a catalogue of localities, this day: the shape of a code and its division by prefix. */
const LOCALITY_CATALOGUES: Readonly<
  Record<
    string,
    { pattern: string; prefixes: Readonly<Record<string, string>> }
  >
> = {
  BR: {
    pattern: '^[0-9]{7}$',
    prefixes: {
      '11': 'RO',
      '12': 'AC',
      '13': 'AM',
      '14': 'RR',
      '15': 'PA',
      '16': 'AP',
      '17': 'TO',
      '21': 'MA',
      '22': 'PI',
      '23': 'CE',
      '24': 'RN',
      '25': 'PB',
      '26': 'PE',
      '27': 'AL',
      '28': 'SE',
      '29': 'BA',
      '31': 'MG',
      '32': 'ES',
      '33': 'RJ',
      '35': 'SP',
      '41': 'PR',
      '42': 'SC',
      '43': 'RS',
      '50': 'MS',
      '51': 'MT',
      '52': 'GO',
      '53': 'DF',
    },
  },
};

/** The divisions each market codes, this day. */
const DIVISIONS: Readonly<Record<string, readonly string[]>> = {
  AR: [
    '00',
    '01',
    '02',
    '03',
    '04',
    '05',
    '06',
    '07',
    '08',
    '09',
    '10',
    '11',
    '12',
    '13',
    '14',
    '16',
    '17',
    '18',
    '19',
    '20',
    '21',
    '22',
    '23',
    '24',
  ],
  BO: ['01', '02', '03', '04', '05', '06', '07', '08', '09'],
  BR: [
    'AC',
    'AL',
    'AM',
    'AP',
    'BA',
    'CE',
    'DF',
    'ES',
    'GO',
    'MA',
    'MG',
    'MS',
    'MT',
    'PA',
    'PB',
    'PE',
    'PI',
    'PR',
    'RJ',
    'RN',
    'RO',
    'RR',
    'RS',
    'SC',
    'SE',
    'SP',
    'TO',
  ],
  CL: [
    'AI',
    'AN',
    'AP',
    'AR',
    'AT',
    'BI',
    'CO',
    'LI',
    'LL',
    'LR',
    'MA',
    'ML',
    'NB',
    'RM',
    'TA',
    'VS',
  ],
  CO: [
    '05',
    '08',
    '11',
    '13',
    '15',
    '17',
    '18',
    '19',
    '20',
    '23',
    '25',
    '27',
    '41',
    '44',
    '47',
    '50',
    '52',
    '54',
    '63',
    '66',
    '68',
    '70',
    '73',
    '76',
    '81',
    '85',
    '86',
    '88',
    '91',
    '94',
    '95',
    '97',
    '99',
  ],
  CR: ['1', '2', '3', '4', '5', '6', '7'],
  DO: [
    '01',
    '02',
    '03',
    '04',
    '05',
    '06',
    '07',
    '08',
    '09',
    '10',
    '11',
    '12',
    '13',
    '14',
    '15',
    '16',
    '17',
    '18',
    '19',
    '20',
    '21',
    '22',
    '23',
    '24',
    '25',
    '26',
    '27',
    '28',
    '29',
    '30',
    '31',
    '32',
  ],
  EC: [
    '01',
    '02',
    '03',
    '04',
    '05',
    '06',
    '07',
    '08',
    '09',
    '10',
    '11',
    '12',
    '13',
    '14',
    '15',
    '16',
    '17',
    '18',
    '19',
    '20',
    '21',
    '22',
    '23',
    '24',
  ],
  GT: [
    '01',
    '02',
    '03',
    '04',
    '05',
    '06',
    '07',
    '08',
    '09',
    '10',
    '11',
    '12',
    '13',
    '14',
    '15',
    '16',
    '17',
    '18',
    '19',
    '20',
    '21',
    '22',
  ],
  HN: [
    '01',
    '02',
    '03',
    '04',
    '05',
    '06',
    '07',
    '08',
    '09',
    '10',
    '11',
    '12',
    '13',
    '14',
    '15',
    '16',
    '17',
    '18',
  ],
  MX: [
    'AGU',
    'BCN',
    'BCS',
    'CAM',
    'CHH',
    'CHP',
    'CMX',
    'COA',
    'COL',
    'DUR',
    'GRO',
    'GUA',
    'HID',
    'JAL',
    'MEX',
    'MIC',
    'MOR',
    'NAY',
    'NLE',
    'OAX',
    'PUE',
    'QUE',
    'ROO',
    'SIN',
    'SLP',
    'SON',
    'TAB',
    'TAM',
    'TLA',
    'VER',
    'YUC',
    'ZAC',
  ],
  NI: [
    '05',
    '10',
    '20',
    '25',
    '30',
    '35',
    '40',
    '45',
    '50',
    '55',
    '60',
    '65',
    '70',
    '75',
    '80',
    '85',
    '90',
  ],
  PA: [
    '01',
    '02',
    '03',
    '04',
    '05',
    '06',
    '07',
    '08',
    '09',
    '10',
    '11',
    '12',
    '13',
    '14',
  ],
  PE: [
    '01',
    '02',
    '03',
    '04',
    '05',
    '06',
    '07',
    '08',
    '09',
    '10',
    '11',
    '12',
    '13',
    '14',
    '15',
    '16',
    '17',
    '18',
    '19',
    '20',
    '21',
    '22',
    '23',
    '24',
    '25',
  ],
  PY: [
    '00',
    '01',
    '02',
    '03',
    '04',
    '05',
    '06',
    '07',
    '08',
    '09',
    '10',
    '11',
    '12',
    '13',
    '14',
    '15',
    '16',
    '17',
  ],
  SV: [
    '01',
    '02',
    '03',
    '04',
    '05',
    '06',
    '07',
    '08',
    '09',
    '10',
    '11',
    '12',
    '13',
    '14',
  ],
  US: [
    'AK',
    'AL',
    'AR',
    'AZ',
    'CA',
    'CO',
    'CT',
    'DC',
    'DE',
    'FL',
    'GA',
    'HI',
    'IA',
    'ID',
    'IL',
    'IN',
    'KS',
    'KY',
    'LA',
    'MA',
    'MD',
    'ME',
    'MI',
    'MN',
    'MO',
    'MS',
    'MT',
    'NC',
    'ND',
    'NE',
    'NH',
    'NJ',
    'NM',
    'NV',
    'NY',
    'OH',
    'OK',
    'OR',
    'PA',
    'PR',
    'RI',
    'SC',
    'SD',
    'TN',
    'TX',
    'UT',
    'VA',
    'VT',
    'WA',
    'WI',
    'WV',
    'WY',
  ],
  UY: [
    'AR',
    'CA',
    'CL',
    'CO',
    'DU',
    'FD',
    'FS',
    'LA',
    'MA',
    'MO',
    'PA',
    'RN',
    'RO',
    'RV',
    'SA',
    'SJ',
    'SO',
    'TA',
    'TT',
  ],
  VE: [
    '01',
    '02',
    '03',
    '04',
    '05',
    '06',
    '07',
    '08',
    '09',
    '10',
    '11',
    '12',
    '13',
    '14',
    '15',
    '16',
    '17',
    '18',
    '19',
    '20',
    '21',
    '22',
    '23',
    '24',
    '25',
  ],
};

const quoted = (values: readonly string[]): string =>
  values.map((value) => `'${value}'`).join(', ');

function marketCheck(columns: AddressColumns): string {
  const clauses = (['number', 'complement', 'district'] as const).map(
    (part) =>
      `(${columns.parts[part]} IS NULL OR coalesce(${columns.country} IN (${quoted(PART_MARKETS[part])}), false))`,
  );
  const localities = Object.entries(LOCALITY_CATALOGUES).map(
    ([country, { pattern, prefixes }]) => {
      const division = Object.entries(prefixes)
        .map(([prefix, code]) => `WHEN '${prefix}' THEN '${code}'`)
        .join(' ');
      return (
        `(coalesce(${columns.country} = '${country}', false) AND ${columns.localityCode} ~ '${pattern}'` +
        ` AND coalesce(${columns.state} = (CASE left(${columns.localityCode}, 2) ${division} END), false))`
      );
    },
  );
  clauses.push(
    `(${[`${columns.localityCode} IS NULL`, ...localities].join(' OR ')})`,
  );
  return clauses.join(' AND ');
}

function divisionCheck(columns: AddressColumns): string {
  const cases = Object.entries(DIVISIONS).map(
    ([country, codes]) =>
      `WHEN '${country}' THEN ${columns.state} IN (${quoted(codes)})`,
  );
  return `${columns.state} IS NULL OR (CASE ${columns.country} ${cases.join(' ')} ELSE true END)`;
}

/** Owned by the role whose grants it acts with, run by the application and nobody else. */
async function restoreClaimAccess(q: QueryRunner): Promise<void> {
  const signature = 'public.pending_registration_claim(uuid)';
  await q.query(
    `ALTER FUNCTION ${signature} OWNER TO virtex_pending_registrations`,
  );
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

type ApplicantColumn = readonly [
  column: string,
  field: string,
  cast?: 'boolean' | 'jsonb' | 'timestamptz',
];

/** The applicant's fields as `PendingRegistrationNamesItsMarket1790203710000` lists them. */
const PREVIOUS_APPLICANT_COLUMNS: ReadonlyArray<ApplicantColumn> = [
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

/** The same, with the parts of the street line and the locality's code after the street. */
const APPLICANT_COLUMNS: ReadonlyArray<ApplicantColumn> = [
  ...PREVIOUS_APPLICANT_COLUMNS.slice(0, 13),
  ['address_number', 'addressNumber'],
  ['address_complement', 'addressComplement'],
  ['address_district', 'addressDistrict'],
  ['city', 'city'],
  ['locality_code', 'localityCode'],
  ...PREVIOUS_APPLICANT_COLUMNS.slice(14),
];

/** The applicant's field as its column takes it; a JSON `null` is no value. */
function applicantValue(
  field: string,
  cast?: 'boolean' | 'jsonb' | 'timestamptz',
): string {
  if (cast === 'jsonb') return `NULLIF(applicant -> '${field}', 'null'::jsonb)`;
  if (cast === 'boolean')
    return `coalesce((applicant ->> '${field}')::boolean, false)`;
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

/** `withParts`: it returns the parts of the street line and the locality's code, after the street and the city. */
function claimFunction(withParts: boolean): string {
  return `
      CREATE FUNCTION public.pending_registration_claim(registration uuid)
        RETURNS TABLE (
          id uuid, email text, first_name text, last_name text, phone text, phone_verified boolean,
          password_hash text, organization_name text, tax_id text, taxpayer_kind text, fiscal_profile jsonb,
          industry text, company_size text, address text,
          ${withParts ? 'address_number text, address_complement text, address_district text, ' : ''}city text,
          ${withParts ? 'locality_code text, ' : ''}state text,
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
               p."industry", p."company_size", p."address",
               ${withParts ? 'p."address_number", p."address_complement", p."address_district", ' : ''}p."city",
               ${withParts ? 'p."locality_code", ' : ''}p."state",
               p."postal_code", p."country_code", p."plan_slug", p."terms_version", p."privacy_version",
               p."terms_accepted_at", p."terms_accepted_ip", p."terms_accepted_user_agent",
               p."status", p."organization_id", p."expires_at"
          FROM public.pending_registrations p
         WHERE p."id" = registration
           FOR UPDATE
      $$
    `;
}
