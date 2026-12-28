/** How a rate is stated, whose it is and where it comes from. */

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
export type ExchangeRateTypeValue = `${ExchangeRateType}`;

/** How the rate between two currencies was worked out. */
export const EXCHANGE_RATE_METHODS = ['IDENTITY', 'DIRECT', 'INVERSE', 'TRIANGULATED'] as const;
export type ExchangeRateMethod = (typeof EXCHANGE_RATE_METHODS)[number];

/** Which rates the history shows: the company's own, the shared market table, or both. */
export enum RateScope {
  TENANT = 'TENANT',
  SHARED = 'SHARED',
  ALL = 'ALL',
}
export type RateScopeValue = `${RateScope}`;

/**
 * Where a feed stands: watching (it reads and compares, writes nothing), active (its figures are the
 * official rates), or switched off.
 */
export enum ExchangeRateFeedStatus {
  SHADOW = 'SHADOW',
  ACTIVE = 'ACTIVE',
  DISABLED = 'DISABLED',
}
export type ExchangeRateFeedStatusValue = `${ExchangeRateFeedStatus}`;
