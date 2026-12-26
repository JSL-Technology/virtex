/**
 * The product's money arithmetic, re-exported where the API has always imported it from.
 *
 * The implementation — integer minor units, half away from zero, the currency's own exponent —
 * lives in `@virtex/shared/types` (ARQ-05), so the till and the web forms round exactly as the
 * ledger and the tax engine do. See `libs/shared/types/src/lib/money/money.ts` for why.
 */
export {
  MoneyError,
  requireFiniteAmount,
  toCents,
  multiplyAmount,
  percentageOf,
  fromCents,
  roundAmount,
  sumAmounts,
  convert,
  toMinorUnits,
  fromMinorUnits,
  roundToCurrency,
  sumInCurrency,
  convertToCurrency,
  allocate,
} from '@virtex/shared/types';
