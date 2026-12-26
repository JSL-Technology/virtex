/**
 * The numbering of internal documents: one series per document type (and, for journal entries,
 * per journal), configured by the company and shared by the API and the settings screen (ARQ-04).
 *
 * Fiscal numbering — the ranges an authority grants (NCF, CAI, folios) — is a layer above this, in
 * e-invoicing: an invoice carries both its internal number and, when issued, its fiscal one.
 */

/** Every document the platform numbers. The value is stored; never rename one. */
export const NUMBER_SERIES_TYPES = [
  'CUSTOMER_INVOICE',
  'QUOTE',
  'CREDIT_NOTE',
  'DEBIT_NOTE',
  'CUSTOMER_RECEIPT',
  'JOURNAL_ENTRY',
  'PURCHASE_REQUISITION',
  'PURCHASE_RFQ',
  'PURCHASE_AGREEMENT',
  'PURCHASE_ORDER',
  'GOODS_RECEIPT',
  'PURCHASE_RETURN',
  'VENDOR_PAYMENT',
  'VENDOR_DEBIT_NOTE',
  'INVENTORY_ADJUSTMENT',
  'STOCK_TRANSFER',
  'FIXED_ASSET',
] as const;

export type NumberSeriesType = (typeof NUMBER_SERIES_TYPES)[number];

/** `YEARLY`: the count restarts each year (the year is part of the key). `NEVER`: one count forever. */
export type NumberSeriesReset = 'YEARLY' | 'NEVER';

/** A series as the settings screen reads it. */
export interface NumberSeriesView {
  id: string;
  type: NumberSeriesType;
  /** What the series belongs to beyond its type — the journal's code for journal entries. */
  scopeLabel: string | null;
  prefix: string;
  pattern: string;
  reset: NumberSeriesReset;
  /** The year the next number is counted in; 0 for a series that never restarts. */
  period: number;
  nextNumber: number;
  nextFormatted: string;
}

/** The longest prefix a series accepts, and what it may contain. */
export const NUMBER_SERIES_PREFIX = { maxLength: 20, pattern: /^[A-Za-z0-9_/-]{0,20}$/ } as const;

const TOKEN = /\{(prefix|year|number)(?::(\d{1,2}))?\}/g;

/**
 * The document number for `number` in a series.
 *
 * `{prefix}`, `{year}` and `{number:N}` (zero-padded to N digits; the number grows past N rather
 * than wrapping, so a busy series produces a longer number, never a repeated one).
 *
 *     formatSeriesNumber('{prefix}-{year}-{number:6}', { prefix: 'PO', year: 2026, number: 42 })
 *     // → 'PO-2026-000042'
 */
export function formatSeriesNumber(pattern: string, value: { prefix: string; year: number; number: number }): string {
  return pattern.replace(TOKEN, (_, token: string, width?: string) => {
    if (token === 'prefix') return value.prefix;
    if (token === 'year') return String(value.year);
    return String(value.number).padStart(width ? Number(width) : 0, '0');
  });
}

/** A pattern is usable when it carries the number, and the year if the series restarts yearly. */
export function isValidSeriesPattern(pattern: string, reset: NumberSeriesReset): boolean {
  if (!/\{number(?::\d{1,2})?\}/.test(pattern)) return false;
  if (reset === 'YEARLY' && !pattern.includes('{year}')) return false;
  return pattern.replace(TOKEN, '').length <= 40 && !/[{}]/.test(pattern.replace(TOKEN, ''));
}
