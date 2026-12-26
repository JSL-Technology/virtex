import { roundToCurrency, roundTyped, sumAmounts, sumInCurrency } from '@virtex/shared/types';

/**
 * Rounded to the currency's minor units, half away from zero — the API's own arithmetic, imported
 * from `@virtex/shared/types` (ARQ-05). The till used to round every amount to two decimals with
 * `Math.round`, so a ticket in pesos chilenos or yen showed cents the server does not charge, and
 * the sale was refused with `pos.totals_changed`.
 *
 * `currency` is the tenant's ISO 4217 code; an unknown or empty one rounds to two decimals.
 */
export function roundMoney(value: number, currency: string): number {
  return roundToCurrency(Number(value) || 0, currency);
}

export function sumMoney(values: readonly number[], currency: string): number {
  return sumInCurrency(values.map((value) => Number(value) || 0), currency);
}

/**
 * Rounded to the cent by the server's own arithmetic. Only for what the server itself still rounds
 * to the cent — a return's refund (`PosReturnsService`) and an offline ticket's change — so the till
 * shows what it will be charged; a sale is priced in its currency's units ({@link roundMoney}).
 */
export function round2(value: number): number {
  return roundTyped(value);
}

export function sum(values: readonly number[]): number {
  return sumAmounts(values.map(round2));
}
