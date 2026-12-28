import type { EntityManager } from 'typeorm';
import { toFraction, toPercent } from '../../common/money';
import { BadRequestError } from '../../i18n/localized.exception';
import { generalTaxRateOn, statutoryTaxRatesOn } from '../../localization/contracts/statutory-tax-rates.contract';
import { companyCountryOf } from '../../organizations/contracts/company.contract';
import { organizationToday } from '../../organizations/contracts/fiscal-today.contract';
import { TaxType } from '../entities/tax.entity';

/**
 * Which consumption-tax rates a document may carry, and which one it carries when nobody says: one
 * answer for a sale, a purchase, a product and the till, always for a date.
 *
 * Two lists decide it. The national one (`statutory_tax_rates`) and the company's own taxes, seeded
 * from it and editable afterwards: that is how a company states a reduced rate for a specific good.
 */

/** Far below the two decimals a rate is written with, and far above the residue of a double. */
const EPSILON = 1e-9;

export interface DocumentTaxRates {
  /** ISO 3166-1 alpha-2 of the company, named in a refusal. */
  countryCode: string | null | undefined;
  /**
   * The national rates in force on the date, as fractions: `null` where the market has no national
   * table (the United States, Brazil), `[]` where nothing was in force that day. Never left out: a
   * document validated against today's rates, or against none, is the defect (audit 2026-11-07, LOC-06).
   */
  statutoryTaxRates: readonly number[] | null;
  /** The company's own percentage taxes in force on the date, as fractions. */
  tenantTaxRates?: readonly number[];
  /** The date, `YYYY-MM-DD`, named in the refusal when no rate is in force on it. */
  taxDate?: string;
}

/** The company's own percentage taxes in force on `date`, as fractions, from the highest down. */
export async function companyTaxRatesOn(manager: EntityManager, organizationId: string, date: string): Promise<number[]> {
  // A fixed amount is not a rate (audit 2026-11-07, FAC-TX-01): «Fijo 50» used to admit a 50 % ITBIS.
  const rows: Array<{ rate: string }> = await manager.query(
    `SELECT DISTINCT "rate" FROM "taxes"
      WHERE "organization_id" = $1 AND "type" = $2 AND "rate" BETWEEN 0 AND 100
        AND ("effective_from" IS NULL OR "effective_from" <= $3::date)
        AND ("effective_to" IS NULL OR "effective_to" >= $3::date)
      ORDER BY "rate" DESC`,
    [organizationId, TaxType.PERCENTAGE, date],
  );
  return rows.map((row) => toFraction(Number(row.rate)));
}

/** Everything the validation of a rate needs, for the date of its document. */
export async function documentTaxRatesOn(
  manager: EntityManager,
  organizationId: string,
  countryCode: string | null | undefined,
  date: string,
): Promise<DocumentTaxRates> {
  return {
    countryCode,
    statutoryTaxRates: await statutoryTaxRatesOn(manager, countryCode, date),
    tenantTaxRates: await companyTaxRatesOn(manager, organizationId, date),
    taxDate: date,
  };
}

/**
 * The company's standard rate on `date` — its today when none is given — as a fraction. Zero where
 * none is set up.
 *
 * It is the country's general rate in force that day, never the highest of the company's list:
 * registering a luxury rate used to make it the default tax of every taxed product (audit
 * 2026-11-07, FAC-TX-02). A document passes its own date: at today's rate, an Ecuadorian invoice of
 * March 2024 was given 15 % and then refused, because its law said 12 %. Only a market with no
 * national rate falls back to the company's own highest one, since there its list is all there is.
 */
export async function standardSalesTaxRate(manager: EntityManager, organizationId: string, date?: string): Promise<number> {
  const on = date ?? (await organizationToday(manager, organizationId));
  const national = await generalTaxRateOn(manager, await companyCountryOf(manager, organizationId), on);
  return national ?? (await companyTaxRatesOn(manager, organizationId, on))[0] ?? 0;
}

/**
 * The rates a document may carry, as fractions from the highest down, or null when nothing constrains
 * them: the market's base is sub-national and the company has stated none.
 */
export function allowedTaxFractions({ statutoryTaxRates, tenantTaxRates = [] }: DocumentTaxRates): number[] | null {
  if (!statutoryTaxRates && tenantTaxRates.length === 0) return null;
  const combined = [...(statutoryTaxRates ?? [])];
  for (const rate of tenantTaxRates) if (!isAmongRates(combined, rate)) combined.push(rate);
  return combined.sort((a, b) => b - a);
}

export function isAmongRates(allowed: readonly number[], rate: number): boolean {
  return allowed.some((known) => Math.abs(known - rate) < EPSILON);
}

/** «18%»: a rate named in a refusal. */
export function ratePercent(rate: number): string {
  return `${toPercent(rate)}%`;
}

/**
 * Refuses a rate neither the law nor the company's own list carries: 17 % of ITBIS would be sent to
 * the authority and rejected there instead of here.
 */
export function assertAllowedTaxRate(requested: number, rates: DocumentTaxRates): void {
  const allowed = allowedTaxFractions(rates);
  if (!allowed || isAmongRates(allowed, requested)) return;
  const countryCode = rates.countryCode ?? '—';
  if (allowed.length === 0) {
    // A date before every period recorded: there is no rate to validate against, so none is
    // assumed (SP-03). The platform records the rate of that period, or the company states its own.
    throw new BadRequestError('invoices.no_tax_rate_in_force_on_date', { countryCode, date: rates.taxDate ?? '—' });
  }
  throw new BadRequestError('invoices.tax_rate_rate_not_valid_country', {
    rate: ratePercent(requested),
    countryCode,
    allowed: allowed.map(ratePercent).join(', '),
  });
}
