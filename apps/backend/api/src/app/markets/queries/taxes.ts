import type { MarketExcise, MarketTaxScheme, MarketWithholdingRegime, WithholdingKind, WithholdingPartyType, WithholdingScope } from '../contracts';
import { knownMarket, marketFor } from '../registry';

/**
 * Taxes across the catalogue: the consumption taxes a company starts with, and the withholding a
 * sale is subject to.
 */

/** The consumption taxes a company of the market starts with; undefined where the product is not sold. */
export function taxSchemeFor(countryCode: string | null | undefined): MarketTaxScheme | undefined {
  return knownMarket(countryCode)?.taxes.scheme;
}

/** The name of the market's principal consumption tax, as the ledger names its accounts. */
export function principalTaxName(countryCode: string | null | undefined): string {
  return marketFor(countryCode).taxes.principalTaxName;
}

/** Calendar days from one `YYYY-MM-DD` to another. */
function calendarDays(from: string, to: string): number {
  const day = (value: string) => Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10)));
  return Math.round((day(to) - day(from)) / 86_400_000);
}

/**
 * Whether a credit note dated `noteDate` still refunds the tax of a sale dated `saleDate` (both
 * `YYYY-MM-DD`, in the company's fiscal calendar): always, unless the market closes that window
 * (`MarketTaxes.creditNoteTaxRefundWindowDays`) and the note is past it.
 */
export function creditNoteRefundsTax(countryCode: string | null | undefined, saleDate: string, noteDate: string): boolean {
  const window = knownMarket(countryCode)?.taxes.creditNoteTaxRefundWindowDays;
  return !window || calendarDays(saleDate, noteDate) <= window.days;
}

/** A withholding table: the market's own, or the one a tenant configured. */
export interface WithholdingTable {
  regimes: readonly MarketWithholdingRegime[];
  configurationRequired: boolean;
}

/**
 * The regimes that apply to a sale, given who buys, who sells and what is sold, on the document's
 * date. At most one of each kind: a document cannot be subject to two rates of the same withholding
 * at once, and where the table would allow it the more specific rule — the one that names the
 * payee's classification — wins over the general one. Nothing applies from a table that still needs
 * the tenant's configuration.
 */
export function applicableWithholdingRegimes<R extends MarketWithholdingRegime>(
  table: { regimes: readonly R[]; configurationRequired: boolean } | undefined,
  context: {
    payer: WithholdingPartyType;
    payee: WithholdingPartyType;
    scope: Exclude<WithholdingScope, 'ANY'>;
    on: string;
    /** The kind of service the document states (`MarketWithholding.serviceCategories`), if any. */
    serviceCategory?: string | null;
    /** The document is an electronic fiscal document (a Dominican e-CF). */
    electronic?: boolean;
    /** What a payment abroad is for (`MarketWithholding.foreignConcepts`), if the payee is abroad. */
    foreignConcept?: string | null;
    /** The payment's base in the market's currency, for a regime with a threshold. */
    baseAmount?: number;
    /**
     * The payee is registered with the tax authority. Unknown (undefined) is treated as registered:
     * the higher rate for an unregistered person is applied only when the record shows it.
     */
    payeeRegistered?: boolean;
  },
): R[] {
  if (!table || table.configurationRequired) return [];

  const matches = table.regimes.filter(
    (regime) =>
      inForceOn(regime, context.on) &&
      regime.payers.includes(context.payer) &&
      (regime.payees === undefined || regime.payees.includes(context.payee)) &&
      (regime.scope === 'ANY' || regime.scope === context.scope) &&
      (regime.serviceCategory === undefined || regime.serviceCategory === (context.serviceCategory ?? null)) &&
      // A payment abroad follows the regimes for payments abroad, and only those; a domestic payee
      // never meets one of them.
      (regime.foreignConcept === undefined
        ? context.payee !== 'FOREIGN'
        : context.payee === 'FOREIGN' && regime.foreignConcept === (context.foreignConcept ?? null)) &&
      (regime.minimumBaseAmount === undefined || (context.baseAmount ?? 0) > regime.minimumBaseAmount) &&
      registrationMatches(regime, context.payeeRegistered) &&
      !waived(regime, context),
  );

  const bestOf = (kind: WithholdingKind): R | undefined => {
    const ofKind = matches.filter((regime) => regime.kind === kind);
    if (ofKind.length <= 1) return ofKind[0];
    // The rule that names the kind of service is the specific one, then the one that names the
    // payee; the one that names neither is the fallback.
    // A threshold the payment crossed is more specific still.
    const specificity = (regime: R) =>
      Number(regime.minimumBaseAmount !== undefined) * 8 +
      Number(regime.payeeRegistration !== undefined) * 4 +
      Number(regime.serviceCategory !== undefined) * 2 +
      Number(Boolean(regime.payees));
    return ofKind.sort((a, b) => specificity(b) - specificity(a))[0];
  };

  return [bestOf('VAT'), bestOf('INCOME')].filter((regime): regime is R => regime !== undefined);
}

/** The regime is lifted: a company payee that invoiced electronically, from the waiver's date. */
function waived(
  regime: MarketWithholdingRegime,
  context: { payee: WithholdingPartyType; on: string; electronic?: boolean },
): boolean {
  if (!context.electronic) return false;
  const anyPayee = regime.waivedForElectronicPayee;
  if (anyPayee && context.on >= anyPayee.effectiveFrom) return true;
  const waiver = regime.waivedForElectronicCompanyPayee;
  if (!waiver || context.on < waiver.effectiveFrom) return false;
  return context.payee === 'COMPANY' || context.payee === 'WITHHOLDING_AGENT';
}

/** Whether the payee's registration is the one the regime is limited to. */
function registrationMatches(regime: MarketWithholdingRegime, registered: boolean | undefined): boolean {
  if (!regime.payeeRegistration) return true;
  const isRegistered = registered ?? true;
  return regime.payeeRegistration === 'REGISTERED' ? isRegistered : !isRegistered;
}

/** True when the period contains the date. Open bounds are null. */
export function inForceOn(period: { effectiveFrom: string | null; effectiveTo: string | null }, date: string): boolean {
  return (!period.effectiveFrom || period.effectiveFrom <= date) && (!period.effectiveTo || period.effectiveTo >= date);
}

/**
 * The market's excises, where the product computes them by the authority's codes (the Dominican
 * ISC of Table I). Undefined where a product's excise is the tenant's own rate and fixed amount.
 */
export function marketExcise(countryCode: string | null | undefined): MarketExcise | undefined {
  return knownMarket(countryCode)?.taxes.excise;
}
