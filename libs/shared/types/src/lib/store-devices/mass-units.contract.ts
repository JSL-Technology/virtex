import { roundQuantity } from '@virtex/shared/money';

/**
 * The units a scale weighs in, by the symbol the unit-of-measure catalogue gives them, and how many
 * kilograms each is (doc 15, V6).
 *
 * These are definitions, not data: the international avoirdupois pound is 0.45359237 kg exactly
 * (1959), the ounce a sixteenth of it, the Dominican quintal 100 lb. The catalogue seed
 * (`tenant-defaults.ts`) takes its weight ratios from here, so a till that converts a scale's
 * reading and a server that converts a purchase line agree to the last digit.
 */
export const MASS_UNIT_KILOGRAMS: Readonly<Record<string, number>> = {
  G: 0.001,
  KG: 1,
  LB: 0.45359237,
  OZ: 0.028349523125,
  QQ: 45.359237,
  TON: 1000,
};

/** Whether a unit-of-measure symbol is a weight: what a scale can measure a line in. */
export function isMassUnit(symbol: string | null | undefined): boolean {
  return !!symbol && Object.prototype.hasOwnProperty.call(MASS_UNIT_KILOGRAMS, symbol.toUpperCase());
}

/**
 * A weight in another unit, to six decimals (the precision of a quantity everywhere in the API).
 * Null when either unit is not a weight: nothing is guessed.
 */
export function convertMass(value: number, from: string, to: string): number | null {
  if (!isMassUnit(from) || !isMassUnit(to) || !Number.isFinite(value)) return null;
  const kilograms = value * MASS_UNIT_KILOGRAMS[from.toUpperCase()];
  return roundQuantity(kilograms / MASS_UNIT_KILOGRAMS[to.toUpperCase()]);
}
