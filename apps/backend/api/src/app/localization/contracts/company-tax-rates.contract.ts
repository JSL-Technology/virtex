import type { EntityManager } from 'typeorm';
import { organizationToday } from '../../organizations/contracts/fiscal-today.contract';

/** The consumption tax of one company on one date. Rates are fractions: 0.18 is 18 %. */
export interface CompanyTaxRates {
  /**
   * The country's general rate in force that day (ITBIS 18 % in the Dominican Republic, IVA 16 % in
   * Mexico); in a market with no national table (the United States, Brazil), the company's own
   * highest percentage rate. Zero where none is set up.
   */
  readonly standard: number;
  /**
   * What a rate written down some day —a product's, a draft's— is on this one. A rate the law
   * replaced is the one that took its place under the same code, so a change of the ITBIS reaches
   * every product the day it takes force without rewriting any of them. A rate in force that day, or
   * one the law never set, is itself.
   */
  onThatDay(rate: number): number;
}

interface Period {
  code: string;
  rate: number;
  from: string;
  to: string | null;
}

const SAME = 1e-6;
const isGeneral = (code: string): boolean => /_(GENERAL|BASIC)$/.test(code);

/**
 * It was `MAX(rate)` of the company's list (audit 2026-11-07, FAC-TX-02), so registering any higher
 * rate — a luxury or excise rate — silently became the default tax of every taxed product.
 *
 * @param date the document's, ISO; the company's own today when there is no document yet.
 */
export async function companyTaxRatesOn(manager: EntityManager, organizationId: string, date?: string | null): Promise<CompanyTaxRates> {
  const day = date ?? (await organizationToday(manager, organizationId));
  const [row]: Array<{ national: Period[] | null; own: Array<Omit<Period, 'code'>> | null }> = await manager.query(
    `SELECT (SELECT json_agg(json_build_object('code', s."tax_code", 'rate', s."rate", 'from', s."effective_from", 'to', s."effective_to"))
               FROM "statutory_tax_rates" s JOIN "organizations" o ON s."country_code" = UPPER(btrim(o."country"))
              WHERE o."id" = $1) AS "national",
            (SELECT json_agg(json_build_object('rate', t."rate", 'from', t."effective_from", 'to', t."effective_to"))
               FROM "taxes" t WHERE t."organization_id" = $1 AND t."type" = 'Porcentaje') AS "own"`,
    [organizationId],
  );
  return companyTaxRates(day, row.national ?? [], row.own ?? []);
}

/** The same, from the periods: percentages, as both tables keep them. */
export function companyTaxRates(day: string, national: readonly Period[], own: ReadonlyArray<{ rate: number; from: string | null; to: string | null }>): CompanyTaxRates {
  const holds = (period: { from: string | null; to: string | null }): boolean => (!period.from || period.from <= day) && (!period.to || period.to >= day);
  const inForce = national.filter(holds);
  const general = inForce.find((period) => isGeneral(period.code));
  const ownInForce = own.filter(holds).map((tax) => Number(tax.rate));
  const standard = Number(general?.rate ?? Math.max(0, ...ownInForce));
  const isOneOf = (rates: readonly number[], percent: number): boolean => rates.some((rate) => Math.abs(Number(rate) - percent) < SAME);

  return {
    standard: Number.isFinite(standard) && standard > 0 ? standard / 100 : 0,
    onThatDay: (rate) => {
      const percent = rate * 100;
      if (isOneOf(inForce.map((period) => period.rate), percent) || isOneOf(ownInForce, percent)) return rate;
      // The general rate first: where two codes had the same figure, it is the one products carry.
      const replaced = national
        .filter((period) => Math.abs(Number(period.rate) - percent) < SAME)
        .sort((a, b) => Number(isGeneral(b.code)) - Number(isGeneral(a.code)))
        .map((period) => inForce.find((current) => current.code === period.code))
        .find((current) => current !== undefined);
      return replaced ? Number(replaced.rate) / 100 : rate;
    },
  };
}
