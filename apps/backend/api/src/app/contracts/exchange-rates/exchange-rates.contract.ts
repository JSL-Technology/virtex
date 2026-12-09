import type { EntityManager } from 'typeorm';

/**
 * The exchange rates every module converts with, as a contract.
 *
 * ## Why a contract, for reference data anyone may read
 *
 * Rates are reference data the platform keeps (`currencies`): accounting, sales, purchasing and
 * treasury all convert with them. A posting reads the company's own quote, its rate type and its
 * tolerance *inside its own transaction* — under the tenant that transaction is scoped to, so the
 * rate it checks is the one the rows it then writes are booked at. Handing that transaction to the
 * resolver class of another module made each of those reads a transaction shared with another
 * module's service (`verify:boundaries`, cross-module-transaction), fifteen times over, and tied
 * every caller to the class that happens to answer today.
 *
 * Speaking this vocabulary keeps the read in the caller's transaction — which is where it has to
 * be — through a typed seam the owner binds: `CurrenciesModule` provides it with its resolver, and a
 * module that converts depends on the contract, not on the class behind it.
 *
 * ## An abstract class, not an interface
 *
 * So that it is its own injection token: Nest resolves it at boot, and a module that converts
 * cannot start without a source of rates — it fails then, not on the first foreign invoice. It has
 * no state and no members of its own, so a test passes any object with these methods.
 */

/**
 * Which rate this is.
 *
 * A currency pair does not have *a* rate on a day; it has several, and which one a document must
 * use is a legal question, not a preference. Colombia's TRM, Mexico's DOF FIX and the Dominican
 * Republic's DGII rate are each the official accounting rate for their jurisdiction and each
 * differs from the interbank mid the market quotes. Argentina has run several simultaneously.
 *
 * The table held one rate per pair per day with no type, so an official rate and a market rate
 * overwrote each other and nothing could say which one a posted document had used.
 */
export enum ExchangeRateType {
  /** The rate the tax authority publishes for accounting and tax purposes. */
  OFFICIAL = 'OFFICIAL',
  /** Interbank mid. What a market data provider quotes. */
  MARKET = 'MARKET',
  /** Bank buy and sell, for a tenant that books at the rate its own bank gave it. */
  BUY = 'BUY',
  SELL = 'SELL',
}

/** How a rate was arrived at, so a posting can be substantiated rather than trusted. */
export interface ResolvedRate {
  rate: number;
  from: string;
  to: string;
  date: string;
  rateType: ExchangeRateType;
  /** `DIRECT`, `INVERSE`, or `TRIANGULATED` through the pivot named in `via`. */
  method: 'IDENTITY' | 'DIRECT' | 'INVERSE' | 'TRIANGULATED';
  via?: string;
  source: string;
  /** The day the underlying quote is from, which may be earlier than `date`. */
  quotedOn: string;
  /**
   * The type asked for, when a different one answered: an OFFICIAL request served by the MARKET
   * quote because the company had no official one on file (FINB-06).
   */
  substitutedFor?: ExchangeRateType;
}

/** An amount converted, the rate it was converted at (six decimals, as stored) and its provenance. */
export interface ConvertedAmount {
  amount: number;
  rate: number;
  resolved: ResolvedRate;
}

export abstract class ExchangeRates {
  /**
   * Units of `toCurrency` for one unit of `fromCurrency`, on the latest date at or before `asOf`.
   * 1 when the currencies match, so a domestic document needs no special case.
   */
  abstract rateFor(
    fromCurrency: string,
    toCurrency: string,
    asOf: Date | string,
    manager?: EntityManager,
    rateType?: ExchangeRateType,
  ): Promise<number>;

  /** The rate and how it was arrived at: what to use wherever the answer is stored or reported. */
  abstract resolve(
    fromCurrency: string,
    toCurrency: string,
    asOf: Date | string,
    manager?: EntityManager,
    rateType?: ExchangeRateType,
  ): Promise<ResolvedRate>;

  /**
   * The rate a posting of the company may be booked at on `date`: its own quote at its rate type,
   * refused when older than the company allows, and — when the caller states one — the stated rate,
   * refused outside the company's tolerance around the quote. Read on the caller's transaction.
   */
  abstract resolveForPosting(
    manager: EntityManager,
    organizationId: string,
    fromCurrency: string,
    toCurrency: string,
    date: string,
    requestedRate: number | null,
  ): Promise<ResolvedRate>;

  /** `amount` expressed in `toCurrency`, rounded to the minor unit. */
  abstract convertAmount(
    amount: number,
    fromCurrency: string,
    toCurrency: string,
    asOf: Date | string,
    manager?: EntityManager,
    rateType?: ExchangeRateType,
  ): Promise<ConvertedAmount>;

  /** The rate type this company keeps its books at. */
  abstract rateTypeFor(organizationId: string, manager?: EntityManager): Promise<ExchangeRateType>;
}
