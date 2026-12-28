import type { EntityManager } from 'typeorm';
import { toFraction } from '../../common/money';

/**
 * The consumption taxes a country's law levies on a date: the only place the product asks it.
 *
 * Read from `statutory_tax_rates`, where every rate carries its period and its legal basis, so a
 * document dated before a rate change is worked out and validated at the rate in force THEN (audit
 * 2026-11-07, LOC-06, FAC-TX-03). No rate is written in the code (`verify:single-source`, rule
 * `statutory-rates`): a calculation that needs one is given it, for the date of its document.
 */
export interface StatutoryTax {
  /** Stable code of the tax within the country (`ITBIS_GENERAL`, `IVA_REDUCED`…). */
  code: string;
  /** The name the authority uses. */
  name: string;
  /** A fraction: 0.18 for 18 %. */
  rate: number;
  /** The one a taxed product bears unless it says another: at most one on each date. */
  general: boolean;
  /** The period it is in force, `YYYY-MM-DD`; still open when `effectiveTo` is null. */
  effectiveFrom: string;
  effectiveTo: string | null;
}

/**
 * The taxes in force on `date`, the general one first and the rest from the highest rate down:
 *  - `null` when the market has no national table at all (the United States, Brazil): there is
 *    nothing to constrain the rate with at national level;
 *  - `[]` when the market has a table but nothing is in force on that date — a document dated
 *    before the earliest period recorded. The caller must refuse rather than guess.
 */
export async function statutoryTaxesOn(
  manager: EntityManager,
  countryCode: string | null | undefined,
  date: string,
): Promise<StatutoryTax[] | null> {
  const country = (countryCode ?? '').trim().toUpperCase();
  if (!country) return null;
  const rows: Array<Omit<StatutoryTax, 'rate'> & { rate: string; inForce: boolean }> = await manager.query(
    `SELECT "tax_code" AS "code", "name", "rate", "is_general" AS "general",
            to_char("effective_from", 'YYYY-MM-DD') AS "effectiveFrom", to_char("effective_to", 'YYYY-MM-DD') AS "effectiveTo",
            ("effective_from" <= $2::date AND ("effective_to" IS NULL OR "effective_to" >= $2::date)) AS "inForce"
       FROM "statutory_tax_rates" WHERE "country_code" = $1
      ORDER BY "is_general" DESC, "rate" DESC, "tax_code"`,
    [country, date],
  );
  if (rows.length === 0) return null;
  return rows.filter((row) => row.inForce).map(({ inForce: _, rate, ...tax }) => ({ ...tax, rate: toFraction(Number(rate)) }));
}

/** The distinct rates in force on `date`, as fractions and from the highest down; null and `[]` as {@link statutoryTaxesOn}. */
export async function statutoryTaxRatesOn(
  manager: EntityManager,
  countryCode: string | null | undefined,
  date: string,
): Promise<number[] | null> {
  const taxes = await statutoryTaxesOn(manager, countryCode, date);
  return taxes && [...new Set(taxes.map((tax) => tax.rate))].sort((a, b) => b - a);
}

/**
 * The general rate in force on `date`, as a fraction: ITBIS 18 % in the Dominican Republic today, IVA
 * 12 % in Ecuador in March 2024 and 15 % a month later. Null where the country has no national rate,
 * or none was in force that day.
 */
export async function generalTaxRateOn(
  manager: EntityManager,
  countryCode: string | null | undefined,
  date: string,
): Promise<number | null> {
  const taxes = await statutoryTaxesOn(manager, countryCode, date);
  return taxes?.find((tax) => tax.general)?.rate ?? null;
}
