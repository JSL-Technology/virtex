/**
 * The ISO 4217 currencies the product knows, as arithmetic needs them: the code, the symbol, and
 * the exponent that drives rounding (ARQ-05).
 *
 * One list for the API, the web client and the till, so that an amount is rounded to the same
 * number of decimals wherever it is computed: Chilean, Paraguayan and Japanese amounts carry none,
 * and a till rounding them to two shows a figure the server then refuses. The names, which are
 * text, stay with the API's catalogue.
 */
export interface CurrencyUnits {
  code: string;
  symbol: string;
  /** ISO 4217 exponent: number of decimal places the currency is expressed in. */
  minorUnits: number;
}

export const CURRENCY_UNITS: readonly CurrencyUnits[] = Object.freeze([
  { code: 'DOP', symbol: 'RD$', minorUnits: 2 },
  { code: 'USD', symbol: 'US$', minorUnits: 2 },
  { code: 'EUR', symbol: '€', minorUnits: 2 },
  { code: 'MXN', symbol: 'MX$', minorUnits: 2 },
  { code: 'COP', symbol: 'CO$', minorUnits: 2 },
  { code: 'CLP', symbol: 'CL$', minorUnits: 0 },
  { code: 'PEN', symbol: 'S/', minorUnits: 2 },
  { code: 'ARS', symbol: 'AR$', minorUnits: 2 },
  { code: 'BRL', symbol: 'R$', minorUnits: 2 },
  { code: 'UYU', symbol: '$U', minorUnits: 2 },
  { code: 'PYG', symbol: '₲', minorUnits: 0 },
  { code: 'BOB', symbol: 'Bs', minorUnits: 2 },
  { code: 'VES', symbol: 'Bs.', minorUnits: 2 },
  { code: 'PAB', symbol: 'B/.', minorUnits: 2 },
  { code: 'CRC', symbol: '₡', minorUnits: 2 },
  { code: 'GTQ', symbol: 'Q', minorUnits: 2 },
  { code: 'HNL', symbol: 'L', minorUnits: 2 },
  { code: 'NIO', symbol: 'C$', minorUnits: 2 },
  { code: 'CAD', symbol: 'CA$', minorUnits: 2 },
  { code: 'GBP', symbol: '£', minorUnits: 2 },
  { code: 'CHF', symbol: 'CHF', minorUnits: 2 },
  { code: 'JPY', symbol: '¥', minorUnits: 0 },
  { code: 'CNY', symbol: 'CN¥', minorUnits: 2 },
]);

const BY_CODE = new Map(CURRENCY_UNITS.map((currency) => [currency.code, currency]));

export function findCurrencyUnits(code: string): CurrencyUnits | undefined {
  return BY_CODE.get((code ?? '').toUpperCase());
}

/**
 * Decimal places a currency is expressed in. Unknown codes fall back to 2, the overwhelmingly
 * common case; a wrong exponent on a known currency is the failure worth preventing, and this list
 * covers every market the product sells into.
 */
export function minorUnitsFor(code: string): number {
  return findCurrencyUnits(code)?.minorUnits ?? 2;
}
