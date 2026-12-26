import type { NumberSeriesReset, NumberSeriesType } from '@virtex/shared/types';

type Language = 'es' | 'en' | 'pt';

export interface NumberSeriesDefaults {
  /** The prefix a new series starts with, in the language the books are kept in. */
  readonly prefix: Readonly<Record<Language, string>>;
  readonly pattern: string;
  readonly reset: NumberSeriesReset;
  /**
   * One series per scope (journal entries: one per journal) rather than one per type. Its prefix is
   * the scope's own code, given by the caller when the series is first used.
   */
  readonly scoped?: true;
}

const same = (prefix: string) => ({ es: prefix, en: prefix, pt: prefix }) as const;

/** `PO-2026-000042`: the format every series that restarts yearly had before ARQ-04. */
const YEARLY = '{prefix}-{year}-{number:6}';
/** `FAC-00000042`: the format of the sales documents, whose series never restarted. */
const CONTINUOUS = '{prefix}{number:8}';

/**
 * What each series starts as. A company changes prefix, format and next number in Settings; these
 * are only the starting point, and they reproduce exactly the numbers each document carried before
 * the two numbering mechanisms were merged (ARQ-04), so no document changes format.
 */
export const NUMBER_SERIES_DEFAULTS: Readonly<Record<NumberSeriesType, NumberSeriesDefaults>> = {
  // Sales: their prefixes were already per language (they lived in `document_sequences`).
  CUSTOMER_INVOICE: { prefix: { es: 'FAC-', en: 'INV-', pt: 'FAT-' }, pattern: CONTINUOUS, reset: 'NEVER' },
  QUOTE: { prefix: { es: 'COT-', en: 'QT-', pt: 'ORC-' }, pattern: CONTINUOUS, reset: 'NEVER' },
  CREDIT_NOTE: { prefix: { es: 'NC-', en: 'CN-', pt: 'NC-' }, pattern: CONTINUOUS, reset: 'NEVER' },
  DEBIT_NOTE: { prefix: { es: 'ND-', en: 'DN-', pt: 'ND-' }, pattern: CONTINUOUS, reset: 'NEVER' },
  // The rest were fixed in code, the same in every language; they stay as they were.
  CUSTOMER_RECEIPT: { prefix: same('REC'), pattern: YEARLY, reset: 'YEARLY' },
  JOURNAL_ENTRY: { prefix: same('GEN'), pattern: YEARLY, reset: 'YEARLY', scoped: true },
  PURCHASE_REQUISITION: { prefix: same('REQ'), pattern: YEARLY, reset: 'YEARLY' },
  PURCHASE_RFQ: { prefix: same('RFQ'), pattern: YEARLY, reset: 'YEARLY' },
  PURCHASE_AGREEMENT: { prefix: same('CTR'), pattern: YEARLY, reset: 'YEARLY' },
  PURCHASE_ORDER: { prefix: same('PO'), pattern: YEARLY, reset: 'YEARLY' },
  GOODS_RECEIPT: { prefix: same('GR'), pattern: YEARLY, reset: 'YEARLY' },
  PURCHASE_RETURN: { prefix: same('DEV'), pattern: YEARLY, reset: 'YEARLY' },
  VENDOR_PAYMENT: { prefix: same('PAY'), pattern: YEARLY, reset: 'YEARLY' },
  VENDOR_DEBIT_NOTE: { prefix: same('ND'), pattern: YEARLY, reset: 'YEARLY' },
  INVENTORY_ADJUSTMENT: { prefix: same('AJ'), pattern: YEARLY, reset: 'YEARLY' },
  STOCK_TRANSFER: { prefix: same('TR'), pattern: YEARLY, reset: 'YEARLY' },
  FIXED_ASSET: { prefix: same('AF'), pattern: YEARLY, reset: 'YEARLY' },
};

/** The scope of a series that is one per type. A uuid so the key keeps its type and is never null. */
export const UNSCOPED = '00000000-0000-0000-0000-000000000000';

export function defaultPrefix(type: NumberSeriesType, language: string | null | undefined): string {
  const prefixes = NUMBER_SERIES_DEFAULTS[type].prefix;
  return prefixes[(language as Language) in prefixes ? (language as Language) : 'es'];
}
