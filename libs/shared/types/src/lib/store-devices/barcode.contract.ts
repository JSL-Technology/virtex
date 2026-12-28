import { fieldRule } from '@virtex/shared/formats';

/** What a reader of codes reads of a packaging: digits, letters and hyphens, nothing else. */
export function isBarcodeText(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9A-Za-z-]+$/.test(value);
}

/** The code in what was read or typed, without the spaces and marks that are not part of it. */
export function barcodeOf(text: string): string {
  return text.replace(/[^0-9A-Za-z-]/g, '');
}

/** The same for the field of a form: blank passes. */
export const barcodeField = fieldRule(isBarcodeText, 'barcode');
