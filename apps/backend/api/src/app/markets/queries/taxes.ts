import { daysBetween } from '@virtex/shared/formats';
import type { WithholdingKind, WithholdingScope } from '@virtex/shared/types';
import type { MarketExcise, MarketWithholdingRegime, PartyTaxRegime, WithholdingPartyType } from '../contracts';
import { knownMarket, marketFor } from '../registry';

/**
 * Taxes across the catalogue: where a market's consumption-tax rates come from, and the withholding
 * a sale is subject to. The national rates themselves are dated rows of `statutory_tax_rates`.
 */

/** Whether the rate of a sale is the sum of the jurisdictions it is sourced to, not a national one. */
export function taxedByJurisdiction(countryCode: string | null | undefined): boolean {
  return marketFor(countryCode).taxes.consumption.model === 'BY_JURISDICTION';
}

/**
 * Whether the company states its own rates before it charges tax: where they are set by jurisdiction,
 * and in a market the product does not know.
 */
export function companyStatesItsTaxRates(countryCode: string | null | undefined): boolean {
  return !knownMarket(countryCode) || taxedByJurisdiction(countryCode);
}

/**
 * Whether a sale into a jurisdiction the company is not registered in carries no tax by law: the
 * United States. Anywhere else a tax that cannot be determined stops the document.
 */
export function untaxedWhereNotRegistered(countryCode: string | null | undefined): boolean {
  const { consumption } = marketFor(countryCode).taxes;
  return consumption.model === 'BY_JURISDICTION' && consumption.noRegistrationMeansNoTax === true;
}

/** The name of the market's principal consumption tax, as the ledger names its accounts. */
export function principalTaxName(countryCode: string | null | undefined): string {
  return marketFor(countryCode).taxes.principalTaxName;
}

/**
 * Whether a credit note dated `noteDate` still refunds the tax of a sale dated `saleDate` (both
 * `YYYY-MM-DD`, in the company's fiscal calendar): always, unless the market closes that window
 * (`MarketTaxes.creditNoteTaxRefundWindowDays`) and the note is past it.
 */
export function creditNoteRefundsTax(countryCode: string | null | undefined, saleDate: string, noteDate: string): boolean {
  const window = knownMarket(countryCode)?.taxes.creditNoteTaxRefundWindowDays;
  return !window || daysBetween(saleDate, noteDate) <= window.days;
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
    /** The payer is known to be a registered taxpayer. Unknown (undefined) is not registered. */
    payerRegistered?: boolean;
    /** The tax regime of its own each one is under (`MarketWithholding.partyTaxRegimes`), if any. */
    payerTaxRegime?: string | null;
    payeeTaxRegime?: string | null;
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
      (regime.payerRegistration === undefined || context.payerRegistered === true) &&
      (regime.payeeTaxRegime === undefined || regime.payeeTaxRegime === (context.payeeTaxRegime ?? null)) &&
      !(context.payerTaxRegime && regime.exceptPayerTaxRegimes?.includes(context.payerTaxRegime)) &&
      !waived(regime, context),
  );

  const bestOf = (kind: WithholdingKind): R | undefined => {
    const ofKind = matches.filter((regime) => regime.kind === kind);
    if (ofKind.length <= 1) return ofKind[0];
    // The rule that names the kind of service is the specific one, then the one that names the
    // payee; the one that names neither is the fallback.
    // A threshold the payment crossed is more specific still, and above them all is the rule for
    // whoever is under a tax regime of its own: it is about that payee whatever it sells.
    const specificity = (regime: R) =>
      Number(regime.payeeTaxRegime !== undefined) * 16 +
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

/** The tax regimes a customer or a supplier may be recorded under in the market; none where it has none. */
export function partyTaxRegimesFor(countryCode: string | null | undefined): readonly PartyTaxRegime[] {
  return knownMarket(countryCode)?.taxes.withholding.partyTaxRegimes ?? [];
}

/** Whether a code is one of the market's party tax regimes. */
export function isPartyTaxRegime(countryCode: string | null | undefined, code: string): boolean {
  return partyTaxRegimesFor(countryCode).some((regime) => regime.code === code);
}

/** The tax regime of its own the company is under, from what it declared to its market's authority. */
export function ownTaxRegime(countryCode: string | null | undefined, fiscalProfile: Readonly<Record<string, unknown>> | null | undefined): string | null {
  return knownMarket(countryCode)?.taxes.withholding.ownTaxRegime?.(fiscalProfile ?? {}) ?? null;
}

/** Whether the company credits the consumption tax of its purchases, given what it declared to its market's authority. */
export function creditsPurchaseTax(countryCode: string | null | undefined, fiscalProfile: Readonly<Record<string, unknown>> | null | undefined): boolean {
  const own = ownTaxRegime(countryCode, fiscalProfile);
  return partyTaxRegimesFor(countryCode).find((regime) => regime.code === own)?.creditsPurchaseTax ?? true;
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
