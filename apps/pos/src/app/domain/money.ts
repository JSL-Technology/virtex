import { roundTyped, sumAmounts } from '@virtex/shared/money';

/** Rounded to the cent by the server's own arithmetic: what the till shows is what it will charge. */
export function round2(value: number): number {
  return roundTyped(value);
}

/** A quantity as the server keeps it: six decimals at most. */
export function roundQuantity(value: number): number {
  return roundTyped(value, 6);
}

export function sum(values: readonly number[]): number {
  return sumAmounts(values.map(round2));
}
