import { isMassUnit } from './mass-units.contract';
import { toCents } from '@virtex/shared/money';

/**
 * The label a label-printing scale sticks on what it weighed, and how the till reads it back
 * (doc 15, V6).
 *
 * GS1 keeps the EAN-13 codes that begin with 20–29 for a shop's own use ("restricted circulation
 * numbers"). A scale prints one on each label: the prefix, the item's code in the scale (its PLU),
 * the weight or the price, and the EAN-13 check digit. How many digits each part takes, and whether
 * the label carries a weight or a price, is set on the scale; the company sets the same layout once
 * here, and every till reads the labels of every scale in the shop.
 *
 *   2 0 | 0 0 1 2 3 | 0 1 2 3 4 | 7        prefix 20, PLU 00123, 1.234 kg (3 decimals), check 7
 *
 * Some scales also put a price check digit in the middle of the value; the shops that use it set
 * `valueCheckDigit`, and the till checks it the way GS1 defines it (the 4- and 5-digit price
 * weighting factors), so a label with a mistyped price is refused rather than charged.
 */
export type ScaleLabelValue = 'WEIGHT' | 'PRICE';

export interface ScaleLabelLayout {
  /** The two-digit prefixes the scales print (each 20–29). */
  prefixes: string[];
  /** Digits of the PLU (4–6); the value takes what is left of the 10 between prefix and check. */
  pluDigits: number;
  value: ScaleLabelValue;
  /** Decimals of the value: of the weight in `weightUnit`, or of the price in the currency. */
  decimals: number;
  /** The unit the scale weighs in, when the label carries a weight. */
  weightUnit: string;
  /** Whether the value is preceded by a GS1 price check digit (only with 4 or 5 value digits). */
  valueCheckDigit: boolean;
}

/** The layout most scales leave the factory with: 20–29, five-digit PLU, weight in kg to the gram. */
export const DEFAULT_SCALE_LABEL_LAYOUT: Readonly<ScaleLabelLayout> = Object.freeze({
  prefixes: ['20', '21', '22', '23', '24', '25', '26', '27', '28', '29'],
  pluDigits: 5,
  value: 'WEIGHT',
  decimals: 3,
  weightUnit: 'KG',
  valueCheckDigit: false,
});

export type ScaleLabelLayoutProblem =
  | 'invalid_prefix'
  | 'invalid_plu_digits'
  | 'invalid_decimals'
  | 'invalid_weight_unit'
  | 'value_check_digit_needs_4_or_5_digits';

/** What is wrong with a layout, or null when a scale could print it. */
export function scaleLabelLayoutProblem(layout: ScaleLabelLayout): ScaleLabelLayoutProblem | null {
  if (!layout.prefixes.length || layout.prefixes.some((prefix) => !/^2\d$/.test(prefix))) return 'invalid_prefix';
  if (!Number.isInteger(layout.pluDigits) || layout.pluDigits < 4 || layout.pluDigits > 6) return 'invalid_plu_digits';
  const valueDigits = scaleLabelValueDigits(layout);
  if (!Number.isInteger(layout.decimals) || layout.decimals < 0 || layout.decimals > Math.min(3, valueDigits)) {
    return 'invalid_decimals';
  }
  if (layout.value === 'WEIGHT' && !isMassUnit(layout.weightUnit)) return 'invalid_weight_unit';
  if (layout.valueCheckDigit && valueDigits !== 4 && valueDigits !== 5) return 'value_check_digit_needs_4_or_5_digits';
  return null;
}

/** Digits left for the value once the prefix, the PLU, the optional price check digit and the EAN-13 check digit are counted. */
export function scaleLabelValueDigits(layout: Pick<ScaleLabelLayout, 'pluDigits' | 'valueCheckDigit'>): number {
  return 10 - layout.pluDigits - (layout.valueCheckDigit ? 1 : 0);
}

/** The EAN-13 / GTIN check digit of the digits before it (GS1 General Specifications §7.9). */
export function gtinCheckDigit(body: string): number {
  let total = 0;
  for (let i = 0; i < body.length; i++) {
    const digit = body.charCodeAt(body.length - 1 - i) - 48;
    total += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (total % 10)) % 10;
}

/** Whether a string of digits ends with its own GTIN check digit. */
export function hasValidGtinCheckDigit(code: string): boolean {
  return /^\d{8,14}$/.test(code) && gtinCheckDigit(code.slice(0, -1)) === Number(code.slice(-1));
}

// GS1 General Specifications §7.9.6: the weighting factors of the price check digit.
const W2 = [0, 2, 4, 6, 8, 9, 1, 3, 5, 7];
const W3 = [0, 3, 6, 9, 2, 5, 8, 1, 4, 7];
const W5PLUS = [0, 5, 1, 6, 2, 7, 3, 8, 4, 9];
const W5MINUS = [0, 5, 9, 4, 8, 3, 7, 2, 6, 1];

/** The GS1 price check digit of a 4- or 5-digit value. */
export function priceCheckDigit(value: string): number {
  const d = [...value].map((c) => c.charCodeAt(0) - 48);
  if (d.length === 4) {
    const total = W2[d[0]] + W2[d[1]] + W3[d[2]] + W5MINUS[d[3]];
    return (total * 3) % 10;
  }
  const total = W5PLUS[d[0]] + W2[d[1]] + W5MINUS[d[2]] + W5PLUS[d[3]] + W2[d[4]];
  const units = (10 - (total % 10)) % 10;
  return W5MINUS.indexOf(units);
}

export type ScaleLabelReading =
  | { plu: string; value: 'WEIGHT'; weight: number; weightUnit: string }
  | { plu: string; value: 'PRICE'; amount: number };

export type ScaleLabelRefusal = 'not_a_scale_label' | 'check_digit' | 'price_check_digit';

/**
 * What a scanned code says, if it is a label of this layout: the PLU, and the weight or the price.
 *
 * - `not_a_scale_label`: not 13 digits, or a prefix the layout does not use — an ordinary barcode,
 *   which the till looks up as one.
 * - `check_digit` / `price_check_digit`: a label of this layout that was misread or mistyped; the
 *   till says so instead of looking up a product it would not find.
 */
export function readScaleLabel(
  code: string,
  layout: ScaleLabelLayout,
): { reading: ScaleLabelReading } | { refused: ScaleLabelRefusal } {
  const digits = code.trim();
  if (!/^\d{13}$/.test(digits) || !layout.prefixes.includes(digits.slice(0, 2))) return { refused: 'not_a_scale_label' };
  if (!hasValidGtinCheckDigit(digits)) return { refused: 'check_digit' };
  const plu = digits.slice(2, 2 + layout.pluDigits);
  let rest = digits.slice(2 + layout.pluDigits, 12);
  if (layout.valueCheckDigit) {
    const check = Number(rest[0]);
    rest = rest.slice(1);
    if (priceCheckDigit(rest) !== check) return { refused: 'price_check_digit' };
  }
  const scaled = Number(rest) / 10 ** layout.decimals;
  return layout.value === 'WEIGHT'
    ? { reading: { plu, value: 'WEIGHT', weight: scaled, weightUnit: layout.weightUnit.toUpperCase() } }
    : { reading: { plu, value: 'PRICE', amount: scaled } };
}

/**
 * The label a scale of this layout would print — for the simulator and the tests, and for a shop
 * that prints its own labels. Null when the PLU or the value does not fit the layout.
 */
export function composeScaleLabel(layout: ScaleLabelLayout, plu: string, value: number, prefix = layout.prefixes[0]): string | null {
  if (!/^\d+$/.test(plu) || plu.length > layout.pluDigits) return null;
  if (!Number.isFinite(value) || value < 0) return null;
  const digits = scaleLabelValueDigits(layout);
  const scaled = toCents(value, layout.decimals);
  if (String(scaled).length > digits) return null;
  const valueText = String(scaled).padStart(digits, '0');
  const body =
    prefix + plu.padStart(layout.pluDigits, '0') + (layout.valueCheckDigit ? String(priceCheckDigit(valueText)) : '') + valueText;
  return body + gtinCheckDigit(body);
}
