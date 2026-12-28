import { currencyDecimals, fromCents } from '../../common/money';

/**
 * The units the payment provider writes its amounts in: 2,900 is twenty-nine dollars, and 2,900 pesos
 * in Chile.
 *
 * The provider follows ISO 4217 save for three currencies it counts its own way: Iceland's and
 * Uganda's are sent with two decimals though neither has any, and Madagascar's with none though the
 * standard gives it two (https://docs.stripe.com/currencies). That is a fact of the provider and of
 * nobody else: what an invoice or a ticket rounds to is `currencyDecimals`. It was three lists, one of
 * them eleven currencies short, so the notice of a failed payment of 5,000 Rwandan francs said 50
 * (audit of 27-dic-2026, FU-36).
 */
const PROVIDER_DECIMALS: Readonly<Record<string, number>> = { ISK: 2, UGX: 2, MGA: 0 };

const billedDecimals = (currency: string): number => PROVIDER_DECIMALS[currency.toUpperCase()] ?? currencyDecimals(currency);

/** How many of the provider's units make one of `currency`. Published beside each amount, so no client has a list. */
export function unitsPerOne(currency: string): number {
  return 10 ** billedDecimals(currency);
}

/** An amount of the provider's, in `currency`. */
export function fromBilledUnits(units: number, currency: string): number {
  return fromCents(units, billedDecimals(currency));
}
