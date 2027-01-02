import type { LanguageCode } from '@virtex/shared/types';
import { marketFor, type Market } from '../../markets';

/**
 * The working data a company starts with, beyond its books.
 *
 * A new tenant had a chart of accounts, journals and a warehouse, and nothing to sell to, nothing to
 * sell, nowhere to take cash and no payroll lines: the first invoice needed a customer created by
 * hand, the first product a category, the first cash sale a till, the first payroll run its
 * concepts. Every competitor ships these; a company that has to build them before it can work is a
 * company that has not started.
 *
 * Written against a bare `query(sql, params)` so it runs inside the signup transaction, and it
 * writes the schema as it stands at the head of the history. Every statement is idempotent:
 * re-running it on a tenant that already has the row (or that renamed it) changes nothing.
 *
 * What provisioning runs, and nothing else. The two migrations that backfilled the companies
 * created before these defaults existed keep their own copy, in the schema of their point in the
 * history (`database/migrations/support/tenant-defaults-1789009800000.ts`): this seed follows the
 * schema, so it cannot run before the migrations that shaped it — calling it from there failed
 * once `payroll_concepts` renamed a column after them.
 */
export interface SqlRunner {
  query(sql: string, params?: unknown[]): Promise<unknown>;
}

/** The translations a seed needs, so this module does not depend on the i18n service's wiring. */
export type Translate = (key: string, language: SeedLanguage) => string;

/**
 * The languages seeded names are written in: the books' (`organizations.books_language`, one of the
 * languages the product writes). The seeds used to read a language from whatever two letters came
 * before a dash, Spanish otherwise; the column holds only the codes now (L-9d). The migrations that
 * seeded tenants keep their own copy (`migrations/support`), so this file follows the product.
 */
export type SeedLanguage = LanguageCode;

export interface TenantDefaultsContext {
  organizationId: string;
  /** The company's market: ISO 3166-1 alpha-2, upper case (`FK_organizations_country`). */
  country: string;
  /** The statutory language of the books: what seeded names are written in. */
  booksLanguage: LanguageCode;
  baseCurrency: string;
  /** The ledger account cash sales post to, when the chart declares one. */
  cashAccountId: string | null;
}

/**
 * Seed one tenant's defaults: its working data, its payment methods and its payroll parameters.
 * Safe to run any number of times. What provisioning runs.
 */
export async function seedTenantDefaults(
  runner: SqlRunner,
  context: TenantDefaultsContext,
  translate: Translate,
): Promise<void> {
  await seedTenantWorkingDefaults(runner, context, translate);
  const t = (key: string) => translate(key, context.booksLanguage);
  const market = marketFor(context.country);
  await seedPaymentMethods(runner, context.organizationId, market, t);
  await seedCompanyPayrollParameters(runner, context.organizationId, market, context.baseCurrency, t);
}

/** The working data: the default customer, a category, the till and the payroll concepts. */
async function seedTenantWorkingDefaults(
  runner: SqlRunner,
  context: TenantDefaultsContext,
  translate: Translate,
): Promise<void> {
  const language = context.booksLanguage;
  const t = (key: string) => translate(key, language);
  const { organizationId } = context;
  const { country } = context;

  // The buyer of every sale that names nobody, under the name its market gives it: «Consumidor
  // final» in the Dominican Republic — where it is also what a consumer invoice (E32) is issued to
  // below the identification threshold —, «Público en general» in Mexico, the SAT's own term, and a
  // «Walk-in customer» in the United States (QA C-06: an English-speaking US company was handed
  // «Consumidor final»). One per company, enforced by the partial unique index on
  // `is_final_consumer`.
  //
  // A customer of that name with no tax id is adopted first rather than duplicated: a company that
  // already created its own by hand, or a database migrated down and up again, keeps one, with its
  // history.
  //
  // It answers the market's buyer fields as what it is (`defaultCustomer.fiscalProfile`): in
  // Argentina, condition 5, Consumidor Final, which every document to it states (L-8b3b). An adopted
  // customer keeps an answer it already gave.
  const market = marketFor(country);
  const finalConsumerName = t(market.documents.defaultCustomer.nameKey);
  const finalConsumerProfile = JSON.stringify(market.documents.defaultCustomer.fiscalProfile);
  await runner.query(
    `UPDATE "customers"
        SET "is_final_consumer" = true,
            "fiscal_profile" = CASE WHEN "fiscal_profile" = '{}'::jsonb THEN $3::jsonb ELSE "fiscal_profile" END
      WHERE "id" = (
        SELECT "id" FROM "customers"
         WHERE "organization_id" = $1 AND lower("companyName") = lower($2) AND "taxId" IS NULL
         ORDER BY "created_at" LIMIT 1)
        AND NOT EXISTS (SELECT 1 FROM "customers" WHERE "organization_id" = $1 AND "is_final_consumer")`,
    [organizationId, finalConsumerName, finalConsumerProfile],
  );
  await runner.query(
    `INSERT INTO "customers" ("organization_id", "companyName", "country", "status", "is_final_consumer", "fiscal_profile")
     SELECT $1, $2, $3, 'ACTIVE', true, $4::jsonb
      WHERE NOT EXISTS (SELECT 1 FROM "customers" WHERE "organization_id" = $1 AND "is_final_consumer")`,
    [organizationId, finalConsumerName, country, finalConsumerProfile],
  );

  // A category for products created before anyone has thought about categories.
  await runner.query(
    `INSERT INTO "product_categories" ("organization_id", "name", "code", "sort_order")
     SELECT $1, $2, 'GENERAL', 0
      WHERE NOT EXISTS (SELECT 1 FROM "product_categories" WHERE "organization_id" = $1)`,
    [organizationId, t('ledger.provisioning.default_category')],
  );

  // The till: a CASH account on the chart's cash account, so a cash sale or receipt has somewhere
  // to land on day one. Skipped when the chart declares no cash account.
  if (context.cashAccountId) {
    await runner.query(
      `INSERT INTO "bank_accounts" ("organization_id", "name", "account_type", "currency_code", "gl_account_id")
       SELECT $1, $2, 'CASH', $3, $4
        WHERE NOT EXISTS (
          SELECT 1 FROM "bank_accounts" WHERE "organization_id" = $1 AND "account_type" = 'CASH'
        )`,
      [organizationId, t('ledger.provisioning.cash_account'), context.baseCurrency, context.cashAccountId],
    );
  }

  // The payroll lines the market's payroll uses in its first month (the Dominican engine's AFP, SFS
  // and ISR; the US FICA, Medicare and income-tax lines), from its market. A market that names
  // none gets none: an empty list is honest, a borrowed one is the defect.
  for (const concept of market.payroll.concepts) {
    await runner.query(
      `INSERT INTO "payroll_concepts"
         ("organization_id", "code", "name", "type", "calculation", "rate", "taxable",
          "contributes_to_social_security", "sort_order", "active", "is_system")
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

/**
 * The payment methods the market starts with (QA C-06).
 *
 * The DGII's seven codes for a Dominican company, marked `is_system` because the authority owns
 * them; ACH, wire, check, card, Zelle and cash for a US company; SAT's `c_FormaPago`, DIAN's «medios
 * de pago», PIX and boleto where those are how the market pays. Idempotent on the code, so a company
 * that already has a method of that code — seeded or its own — keeps it as it is.
 */
export async function seedPaymentMethods(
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
      [organizationId, method.code, t(method.nameKey), method.kind, method.fiscalCode, fixed, (index + 1) * 10],
    );
  }
}

/**
 * The payroll figures a company keeps for itself, as editable statutory defaults (QA C-06).
 *
 * Only for a market that says the company keeps them (`statutoryParameters: 'COMPANY'`); the
 * Dominican rates are the platform's and live in the global statutory tables. Idempotent on
 * (code, effective date): a company that already recorded a figure for that date keeps its own, and
 * next year's defaults are added beside this year's rather than over them.
 */
export async function seedCompanyPayrollParameters(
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

