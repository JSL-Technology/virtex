import { FiscalRangeSecretKind } from '../entities/fiscal-document-range.entity';
import { checkAuthorisedFolios } from './cl/authorised-folios';
import { checkTechnicalKey } from './co/technical-key';
import type { RangeSecretCheck } from './range-secret';

/**
 * The check of each kind of range secret, registered by the driver of the regime whose authority
 * issues it (F-52) — the same job `fiscal-regime.registry.ts` does for the adapters, for the checks
 * that the shared range service needs without an adapter: this file imports only the checks, so the
 * range service reaches them without importing the adapters that depend on it.
 *
 * Exhaustive over the kinds: a kind added to the enum without its check here does not compile.
 */
export const RANGE_SECRET_CHECKS: {
  readonly [Kind in FiscalRangeSecretKind]: RangeSecretCheck;
} = {
  [FiscalRangeSecretKind.AUTHORISED_FOLIOS]: checkAuthorisedFolios,
  [FiscalRangeSecretKind.TECHNICAL_KEY]: checkTechnicalKey,
};
