import { roundTyped, sumAmounts } from '@virtex/shared/money';

/** Rounded to the cent by the server's own arithmetic: what the till shows is what it will charge. */
export function round2(value: number): number {
  return roundTyped(value);
}

export function sum(values: readonly number[]): number {
  return sumAmounts(values.map(round2));
}
