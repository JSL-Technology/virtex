/**
 * What an authority issues WITH an authorised range, and how its regime's driver checks it (F-47,
 * F-52).
 *
 * A range whose secret is missing, or is another range's, draws its numbers and fails only when a
 * document is built from one: the number is spent and the document is not issued. So the secret is
 * checked when the range is registered, for what can be checked of it — and what can be checked is
 * the authority's format, which only the driver of its regime knows (`regimes/<cc>/`). The shared
 * range service knows the kind the market declares (`markets/<cc>/einvoicing.ts`, `rangeSecret`)
 * and asks the check registered for that kind (`range-secret-checks.ts`).
 */

/** The range a secret is checked against. */
export interface RangeSecretSubject {
  /** The company's identifier as recorded (`organizations.tax_id`), or null when it has none. */
  companyTaxId: string | null;
  /** The range being registered. */
  documentType: string;
  from: number;
  to: number;
}

/**
 * A driver's check of the secret its authority issues: the secret as it will be stored, or a
 * `BadRequestError` naming what is wrong, in the authority's own terms.
 */
export type RangeSecretCheck = (
  secret: string,
  subject: RangeSecretSubject,
) => string;
