import { CURRENCY_UNITS, minorUnitsFor } from '@virtex/shared/types';

/**
 * The ISO 4217 currencies the product ships knowing about.
 *
 * `currency` is referenced by a foreign key from `invoices.currency_code`, `vendor_bills` and
 * `quotes`, and nothing ever populated it. The table was empty in every environment, so the very
 * first invoice a tenant tried to issue violated `FK_ac87bccead7522c5bed20d3b996` — a constraint
 * error surfacing as a 500 with no explanation. A currency list is reference data, identical for
 * every tenant, and belongs in code where it is reviewable, not in a manual INSERT somebody has to
 * remember per environment.
 *
 * The list covers the currency of every market in `COUNTRY_FISCAL_PROFILES` plus the majors a
 * Latin American exporter actually invoices in. The code, symbol and exponent are the product's one
 * list, in `@virtex/shared/types` (ARQ-05), so every place that rounds an amount uses the same
 * exponent; the names, which are reference data for the `currency` table, are kept here.
 */
export interface CurrencyDefinition {
  code: string;
  name: string;
  symbol: string;
  /** ISO 4217 exponent: number of decimal places the currency is expressed in. */
  minorUnits: number;
}

const NAMES: Readonly<Record<string, string>> = {
  DOP: 'Peso dominicano',
  USD: 'Dólar estadounidense',
  EUR: 'Euro',
  MXN: 'Peso mexicano',
  COP: 'Peso colombiano',
  CLP: 'Peso chileno',
  PEN: 'Sol peruano',
  ARS: 'Peso argentino',
  BRL: 'Real brasileño',
  UYU: 'Peso uruguayo',
  PYG: 'Guaraní paraguayo',
  BOB: 'Boliviano',
  VES: 'Bolívar venezolano',
  PAB: 'Balboa panameño',
  CRC: 'Colón costarricense',
  GTQ: 'Quetzal guatemalteco',
  HNL: 'Lempira hondureño',
  NIO: 'Córdoba nicaragüense',
  CAD: 'Dólar canadiense',
  GBP: 'Libra esterlina',
  CHF: 'Franco suizo',
  JPY: 'Yen japonés',
  CNY: 'Yuan chino',
};

export const CURRENCY_CATALOGUE: readonly CurrencyDefinition[] = Object.freeze(
  CURRENCY_UNITS.map((currency) => ({ ...currency, name: NAMES[currency.code] ?? currency.code })),
);

const BY_CODE = new Map(CURRENCY_CATALOGUE.map((c) => [c.code, c]));

export function findCurrency(code: string): CurrencyDefinition | undefined {
  return BY_CODE.get((code ?? '').toUpperCase());
}

export { minorUnitsFor };
