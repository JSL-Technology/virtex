import { marketFor, type Market } from '../../../markets';

/**
 * The defaults every company starts with, as TenantWorkingDefaults1789009800000 and
 * CountryPacks1789010300000 backfill them for the companies that predate them — written in the
 * schema of that point in the history, where `payroll_concepts` still calls its social security
 * flag `contributes_to_tss` (PayrollContributionCatalogue1789480000000 renames it).
 *
 * The two migrations used to call the application's seed (`database/seeds/tenant-defaults.ts`),
 * which writes the schema as it stands at the head of the history: once the column was renamed,
 * a database migrating up through them with a company in a market whose payroll has concepts
 * stopped at `column "contributes_to_social_security" does not exist`. A migration writes the
 * schema of its place in the history, so what they write is fixed here and the application's seed
 * evolves on its own. The rows come from today's market catalogue; the columns are those of 1789.
 *
 * Not in `migrations/`: TypeORM takes every function a file there exports for a migration.
 */

export interface SqlRunner {
  query(sql: string, params?: unknown[]): Promise<unknown>;
}

export type SeedLanguage = 'es' | 'en' | 'pt';

export type Translate = (key: string, language: SeedLanguage) => string;

export interface TenantDefaultsContext {
  organizationId: string;
  /** ISO 3166-1 alpha-2 of the company, upper case. */
  country: string | null;
  /** The statutory language of the books: what seeded names are written in. */
  booksLanguage: string | null;
  baseCurrency: string;
  /** The ledger account cash sales post to, when the chart declares one. */
  cashAccountId: string | null;
}

/**
 * Units of measure, keyed by the code products and documents carry (`UND` is the product default).
 * Platform reference data, shared by every tenant: the catalogue TenantWorkingDefaults1789009800000
 * creates, and removes on down where nothing references a unit.
 */
export const UNITS_OF_MEASURE: ReadonlyArray<{
  symbol: string;
  category: string;
  nameKey: string;
}> = [
  { symbol: 'UND', category: 'Units', nameKey: 'uom.unit' },
  { symbol: 'PAR', category: 'Units', nameKey: 'uom.pair' },
  { symbol: 'DOC', category: 'Units', nameKey: 'uom.dozen' },
  { symbol: 'CJ', category: 'Units', nameKey: 'uom.box' },
  { symbol: 'PAQ', category: 'Units', nameKey: 'uom.pack' },
  { symbol: 'JGO', category: 'Units', nameKey: 'uom.set' },
  { symbol: 'SRV', category: 'Units', nameKey: 'uom.service' },
  { symbol: 'G', category: 'Weight', nameKey: 'uom.gram' },
  { symbol: 'KG', category: 'Weight', nameKey: 'uom.kilogram' },
  { symbol: 'LB', category: 'Weight', nameKey: 'uom.pound' },
  { symbol: 'OZ', category: 'Weight', nameKey: 'uom.ounce' },
  { symbol: 'QQ', category: 'Weight', nameKey: 'uom.hundredweight' },
  { symbol: 'TON', category: 'Weight', nameKey: 'uom.tonne' },
  { symbol: 'CM', category: 'Length', nameKey: 'uom.centimetre' },
  { symbol: 'M', category: 'Length', nameKey: 'uom.metre' },
  { symbol: 'IN', category: 'Length', nameKey: 'uom.inch' },
  { symbol: 'FT', category: 'Length', nameKey: 'uom.foot' },
  { symbol: 'M2', category: 'Area', nameKey: 'uom.square_metre' },
  { symbol: 'FT2', category: 'Area', nameKey: 'uom.square_foot' },
  { symbol: 'M3', category: 'Volume', nameKey: 'uom.cubic_metre' },
  { symbol: 'ML', category: 'Volume', nameKey: 'uom.millilitre' },
  { symbol: 'L', category: 'Volume', nameKey: 'uom.litre' },
  { symbol: 'GAL', category: 'Volume', nameKey: 'uom.gallon' },
  { symbol: 'HR', category: 'Time', nameKey: 'uom.hour' },
  { symbol: 'DIA', category: 'Time', nameKey: 'uom.day' },
  { symbol: 'MES', category: 'Time', nameKey: 'uom.month' },
];

/** The global unit-of-measure catalogue. Idempotent on the symbol. */
export async function seedUnitsOfMeasure(runner: SqlRunner): Promise<void> {
  for (const unit of UNITS_OF_MEASURE) {
    await runner.query(
      `INSERT INTO "unit_of_measure" ("symbol", "category", "nameKey")
       VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
      [unit.symbol, unit.category, unit.nameKey],
    );
  }
}

function seedLanguage(value: string | null | undefined): SeedLanguage {
  const base = (value ?? '').toLowerCase().split(/[-_]/)[0];
  return base === 'en' || base === 'pt' ? base : 'es';
}

/** What CountryPacks1789010300000 backfills: the working data, the payment methods and the payroll figures. */
export async function seedTenantDefaults1789(
  runner: SqlRunner,
  context: TenantDefaultsContext,
  translate: Translate,
): Promise<void> {
  await seedTenantWorkingDefaults1789(runner, context, translate);
  const t = (key: string) =>
    translate(key, seedLanguage(context.booksLanguage));
  const market = marketFor(context.country);
  await seedPaymentMethods(runner, context.organizationId, market, t);
  await seedCompanyPayrollParameters(
    runner,
    context.organizationId,
    market,
    context.baseCurrency,
    t,
  );
}

/** What TenantWorkingDefaults1789009800000 backfills: the default customer, a category, the till and the payroll concepts. */
export async function seedTenantWorkingDefaults1789(
  runner: SqlRunner,
  context: TenantDefaultsContext,
  translate: Translate,
): Promise<void> {
  const language = seedLanguage(context.booksLanguage);
  const t = (key: string) => translate(key, language);
  const { organizationId } = context;
  const country = context.country?.toUpperCase() ?? null;

  // The buyer of every sale that names nobody, under its market's name; a customer of that name
  // with no tax id is adopted first rather than duplicated.
  const market = marketFor(country);
  const finalConsumerName = t(market.documents.defaultCustomer.nameKey);
  await runner.query(
    `UPDATE "customers" SET "is_final_consumer" = true
      WHERE "id" = (
        SELECT "id" FROM "customers"
         WHERE "organization_id" = $1 AND lower("companyName") = lower($2) AND "taxId" IS NULL
         ORDER BY "created_at" LIMIT 1)
        AND NOT EXISTS (SELECT 1 FROM "customers" WHERE "organization_id" = $1 AND "is_final_consumer")`,
    [organizationId, finalConsumerName],
  );
  await runner.query(
    `INSERT INTO "customers" ("organization_id", "companyName", "country", "status", "is_final_consumer")
     SELECT $1, $2, $3, 'ACTIVE', true
      WHERE NOT EXISTS (SELECT 1 FROM "customers" WHERE "organization_id" = $1 AND "is_final_consumer")`,
    [organizationId, finalConsumerName, country],
  );

  await runner.query(
    `INSERT INTO "product_categories" ("organization_id", "name", "code", "sort_order")
     SELECT $1, $2, 'GENERAL', 0
      WHERE NOT EXISTS (SELECT 1 FROM "product_categories" WHERE "organization_id" = $1)`,
    [organizationId, t('ledger.provisioning.default_category')],
  );

  if (context.cashAccountId) {
    await runner.query(
      `INSERT INTO "bank_accounts" ("organization_id", "name", "account_type", "currency_code", "gl_account_id")
       SELECT $1, $2, 'CASH', $3, $4
        WHERE NOT EXISTS (
          SELECT 1 FROM "bank_accounts" WHERE "organization_id" = $1 AND "account_type" = 'CASH'
        )`,
      [
        organizationId,
        t('ledger.provisioning.cash_account'),
        context.baseCurrency,
        context.cashAccountId,
      ],
    );
  }

  for (const concept of market.payroll.concepts) {
    await runner.query(
      `INSERT INTO "payroll_concepts"
         ("organization_id", "code", "name", "type", "calculation", "rate", "taxable",
          "contributes_to_tss", "sort_order", "active", "is_system")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true, $10)
       ON CONFLICT DO NOTHING`,
      [
        organizationId,
        concept.code,
        t(concept.nameKey),
        concept.type,
        concept.calculation,
        concept.rate,
        concept.taxable,
        concept.contributesToSocialSecurity,
        concept.sortOrder,
        concept.isSystem,
      ],
    );
  }
}

async function seedPaymentMethods(
  runner: SqlRunner,
  organizationId: string,
  market: Market,
  t: (key: string) => string,
): Promise<void> {
  const fixed = market.payments.catalogue === 'AUTHORITY_FIXED';
  for (const [index, method] of market.payments.defaults.entries()) {
    await runner.query(
      `INSERT INTO "payment_methods"
         ("organization_id", "code", "name", "kind", "fiscal_code", "is_system", "is_active", "sort_order")
       VALUES ($1, $2, $3, $4, $5, $6, true, $7)
       ON CONFLICT ("organization_id", "code") DO NOTHING`,
      [
        organizationId,
        method.code,
        t(method.nameKey),
        method.kind,
        method.fiscalCode,
        fixed,
        (index + 1) * 10,
      ],
    );
  }
}

async function seedCompanyPayrollParameters(
  runner: SqlRunner,
  organizationId: string,
  market: Market,
  currency: string,
  t: (key: string) => string,
): Promise<void> {
  if (market.payroll.statutoryParameters !== 'COMPANY') return;
  for (const parameter of market.payroll.parameters) {
    await runner.query(
      `INSERT INTO "payroll_company_parameters"
         ("organization_id", "country_code", "code", "name", "kind", "employee_rate", "employer_rate",
          "wage_base", "threshold", "credit_rate", "amount", "currency_code", "effective_from",
          "source", "legal_basis", "requires_input", "active")
       SELECT $1::uuid, $2::varchar, $3::varchar, $4::varchar, $5::varchar, $6::numeric, $7::numeric,
              $8::numeric, $9::numeric, $10::numeric, $11::numeric, $12::varchar, $13::date,
              'STATUTORY_DEFAULT', $14::varchar, $15::boolean, true
        WHERE NOT EXISTS (
          SELECT 1 FROM "payroll_company_parameters"
           WHERE "organization_id" = $1::uuid AND "code" = $3::varchar AND "effective_from" = $13::date)`,
      [
        organizationId,
        market.code,
        parameter.code,
        t(parameter.nameKey),
        parameter.kind,
        parameter.employeeRate ?? null,
        parameter.employerRate ?? null,
        parameter.wageBase ?? null,
        parameter.threshold ?? null,
        parameter.creditRate ?? null,
        parameter.amount ?? null,
        currency,
        parameter.effectiveFrom,
        parameter.legalBasis,
        parameter.requiresInput === true,
      ],
    );
  }
}
