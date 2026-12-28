import { currencyDecimals } from '@virtex/shared/money';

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
 * Latin American exporter actually invoices in. How many decimals each has is not said here: whoever
 * computes an amount, the till included, reads it from `currencyDecimals` (`@virtex/shared/money`).
 */
export interface CurrencyDefinition {
  code: string;
  name: string;
  symbol: string;
  /** ISO 4217 exponent: number of decimal places the currency is expressed in. */
  minorUnits: number;
}

const currency = (code: string, name: string, symbol: string): CurrencyDefinition => ({ code, name, symbol, minorUnits: currencyDecimals(code) });

export const CURRENCY_CATALOGUE: readonly CurrencyDefinition[] = Object.freeze([
  currency('DOP', 'Peso dominicano', 'RD$'),
  currency('USD', 'Dólar estadounidense', 'US$'),
  currency('EUR', 'Euro', '€'),
  currency('MXN', 'Peso mexicano', 'MX$'),
  currency('COP', 'Peso colombiano', 'CO$'),
  currency('CLP', 'Peso chileno', 'CL$'),
  currency('PEN', 'Sol peruano', 'S/'),
  currency('ARS', 'Peso argentino', 'AR$'),
  currency('BRL', 'Real brasileño', 'R$'),
  currency('UYU', 'Peso uruguayo', '$U'),
  currency('PYG', 'Guaraní paraguayo', '₲'),
  currency('BOB', 'Boliviano', 'Bs'),
  currency('VES', 'Bolívar venezolano', 'Bs.'),
  currency('PAB', 'Balboa panameño', 'B/.'),
  currency('CRC', 'Colón costarricense', '₡'),
  currency('GTQ', 'Quetzal guatemalteco', 'Q'),
  currency('HNL', 'Lempira hondureño', 'L'),
  currency('NIO', 'Córdoba nicaragüense', 'C$'),
  currency('CAD', 'Dólar canadiense', 'CA$'),
  currency('GBP', 'Libra esterlina', '£'),
  currency('CHF', 'Franco suizo', 'CHF'),
  currency('JPY', 'Yen japonés', '¥'),
  currency('CNY', 'Yuan chino', 'CN¥'),
]);

const BY_CODE = new Map(CURRENCY_CATALOGUE.map((c) => [c.code, c]));

export function findCurrency(code: string): CurrencyDefinition | undefined {
  return BY_CODE.get((code ?? '').toUpperCase());
}
