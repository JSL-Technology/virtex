import type { EntityManager } from 'typeorm';
import type { MarketWithholdingRegime, TaxpayerType } from '../../markets';

/**
 * What is withheld on a document, as a contract: the resolver's question and its answer.
 *
 * ## Why a contract
 *
 * Sales and Purchasing both decide what to withhold inside their own document's transaction, and
 * both used to import the resolver's service from fiscal localization — a private import of another
 * module, and a transaction handed to that module's service (`verify:boundaries`). The resolver
 * belongs to Configuration (`localization/fiscal`); this is how every document reaches it, through
 * the sanctioned seam the boundary checker recognises. `WithholdingModule` binds it.
 *
 * ## An abstract class, not an interface
 *
 * So that it is its own injection token, as `TaxCalculation` is: a module that withholds cannot boot
 * without the resolver — it fails at start, not on the first document.
 */

/** What the server decided to withhold on a document, and why. */
export interface ResolvedWithholding {
  /** Fraction of the output tax withheld at source. */
  taxWithholdingRate: number;
  /** Fraction of the taxable base withheld on account of income tax. */
  incomeTaxWithholdingRate: number;
  /** The regime codes applied, recorded on the document so a filing can be traced to its rule. */
  regimeCodes: string[];
  /** The regimes themselves, for a screen to say which rule withholds what; empty for an override. */
  regimes: readonly MarketWithholdingRegime[];
  /**
   * Set when the rates are the caller's rather than the catalogue's, with the reason given.
   *
   * An exception is legitimate — a market this product does not model, a designation that changed
   * this morning, a rate a tenant's advisor is certain of and the table is not. It is recorded
   * rather than refused, and it is never silent.
   */
  override?: { reason: string; supersededRegimeCodes: string[] };
}

/** What the caller may state, and the justification that makes it acceptable. */
export interface WithholdingRequest {
  taxWithholdingRate?: number;
  incomeTaxWithholdingRate?: number;
  /** Why the stated rates differ from the ones the regimes produce. */
  withholdingOverrideReason?: string;
  /**
   * The document's date (`YYYY-MM-DD`). Only the regimes in force on it apply (audit 2026-11-07,
   * CMP-05). Required: withholding on a backdated document is the one in force on its date.
   */
  documentDate: string;
  /**
   * The kind of service the document states, by a code of the market's `serviceCategories`, for
   * the regimes limited to one (Dominican Norma General 02-05). None: those regimes do not apply.
   */
  serviceCategory?: string | null;
  /** The document is an electronic fiscal document, which some waivers turn on (NG 02-2026). */
  electronicDocument?: boolean;
  /**
   * What a payment abroad is for, by a code of the market's `foreignConcepts`. A purchase from a
   * supplier established abroad is withheld under the market's regimes for payments abroad only
   * when it states one.
   */
  foreignConcept?: string | null;
  /**
   * A purchase backed by the market's document for a supplier its authority does not know as a
   * taxpayer (the Dominican «comprobante de compras»): the payee is an unregistered natural person
   * by the document's own definition, with or without a tax identifier on record, and even before
   * anybody classified them.
   */
  unregisteredPayee?: boolean;
  /** The document's base in the market's currency, for a regime with a threshold. */
  baseAmountInMarketCurrency?: number;
}

/** What of a supplier decides what is withheld from it. */
export interface PurchasePayee {
  taxpayerType?: TaxpayerType | null;
  /** The tax regime of its own it is under (`MarketWithholding.partyTaxRegimes`), if any. */
  taxRegime?: string | null;
  country?: string | null;
  taxId?: string | null;
}

/**
 * Resolving withholding on the server, from the parties and the sale.
 *
 * ## What this replaces
 *
 * `taxWithholdingRate` and `incomeTaxWithholdingRate` came off the create-invoice request as any
 * fraction between 0 and 1, and nothing compared them to anything. The consumption-tax rate had
 * long been derived from the tenant's catalogue and validated against the country's scheme; the
 * withholdings — which are the amounts the buyer remits to the authority on the seller's behalf,
 * and which the seller then claims as a credit — were whatever the client sent.
 *
 * That is a filing defect in both directions. Under-withhold and the seller owes the difference
 * with penalties; over-withhold and the buyer has been charged money nobody had the authority to
 * charge. It is also unreconstructable after the fact: nothing recorded which rule, if any, the
 * figure was supposed to come from.
 *
 * ## The order of authority
 *
 * 1. A regime the tenant configured for itself. Their accountant is the authority on their
 *    filings, rates move by decree, and most of this product's markets are ones where the
 *    built-in catalogue deliberately holds nothing.
 * 2. The built-in catalogue for the tenant's country, for the markets whose regimes can be stated
 *    nationally.
 * 3. A rate stated on the request — accepted only with a reason, recorded as an override.
 *
 * A request that states a rate matching what the regimes produce is not an override; it is the
 * client agreeing with the server, and needs no justification.
 */
/**
 * The customer a sale's withholdings depend on: who they are and how the authority classifies them.
 * A shape, not the customer entity — the resolver is fiscal localization, which both the sales and
 * the purchase sides use, and it may not import either (ARQ-01).
 */
export interface WithholdingPayer {
  readonly id: string;
  readonly taxpayerType?: TaxpayerType | null;
  /** The payer's tax regime, where its market has one that changes what it withholds. */
  readonly taxRegime?: string | null;
  /** The counterparty's country, where it states one: ISO 3166-1 alpha-2. */
  readonly country: string | null;
}

/** The resolver: the company's regimes, the counterparty's classification, the document's date. */
export abstract class WithholdingResolution {
  /** What to withhold from a customer on a sale, inside the sale's transaction. */
  abstract resolve(
    manager: EntityManager,
    organizationId: string,
    customer: WithholdingPayer,
    scope: 'SERVICES' | 'GOODS',
    request: WithholdingRequest,
  ): Promise<ResolvedWithholding>;

  /** What to withhold from a supplier on a purchase, inside the purchase's transaction. */
  abstract resolveForPurchase(
    manager: EntityManager,
    organizationId: string,
    supplier: PurchasePayee & { id: string },
    scope: 'SERVICES' | 'GOODS',
    request: WithholdingRequest,
  ): Promise<ResolvedWithholding>;
}
