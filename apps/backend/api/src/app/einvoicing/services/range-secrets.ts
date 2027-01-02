import { FiscalRangeSecretKind } from '../entities/fiscal-document-range.entity';
import type { RangeSecretSubject } from '../regimes/range-secret';
import { RANGE_SECRET_CHECKS } from '../regimes/range-secret-checks';

/**
 * What an authority issues with a range, checked against the range before the range is kept
 * (F-47).
 *
 * A secret is required wherever the market's authority issues one, it is the kind that authority
 * issues — the market's fact (`rangeSecret`), not the caller's — and it is checked here, once, for
 * what can be checked of it. The check is the one the regime's driver registered for the kind
 * (`regimes/range-secret-checks.ts`, F-52): this shared service knows no authority's format.
 *
 * @throws BadRequestError naming what is wrong, in the authority's own terms.
 */
export function checkedRangeSecret(
  kind: FiscalRangeSecretKind,
  secret: string,
  subject: RangeSecretSubject,
): string {
  return RANGE_SECRET_CHECKS[kind](secret, subject);
}
