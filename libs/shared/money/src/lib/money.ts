/**
 * Money arithmetic, for the API, the web client, the till and the e-CF builder: integer minor
 * units, half away from zero, the currency's own exponent.
 *
 * There is ONE implementation, and this is not it: it lives in `@virtex/shared/types`
 * (`lib/money/money.ts`, which says why it works the way it does), because the contracts of that
 * library compute with it — a payment schedule allocates its instalments to the cent, a retail
 * price rounds to the currency — and a `type:types` library may depend only on `type:types`
 * libraries. This entry point re-exports it, so the code that imports `@virtex/shared/money` and
 * the code that imports `@virtex/shared/types` round the same number the same way. Two copies of
 * this arithmetic are exactly the defect it exists to remove: the till once showed RD$2.38 of tax
 * where the server charged RD$2.39.
 */
export {
  MoneyError,
  allocate,
  convert,
  convertToCurrency,
  fromCents,
  fromMinorUnits,
  multiplyAmount,
  percentageOf,
  requireFiniteAmount,
  roundAmount,
  roundToCurrency,
  roundTyped,
  sumAmounts,
  sumInCurrency,
  toCents,
  toMinorUnits,
} from '@virtex/shared/types';
export { CURRENCY_UNITS, findCurrencyUnits, minorUnitsFor, type CurrencyUnits } from '@virtex/shared/types';
