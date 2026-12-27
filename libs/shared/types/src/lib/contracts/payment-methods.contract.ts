import type { LocalizedName } from '../i18n/localized-name.contract';

/**
 * How a document says it was paid, for the server, the web client and the till.
 *
 * The invoice, the receipt and the till each kept a list of their own. A receipt recorded `CHEQUE`
 * and the returns looked for the invoice's `CHECK`, so a cheque reached the DGII's 623 as «other»
 * and the file was refused (audit 2026-12-27, FU-34). There is one list now: this one.
 */

/**
 * How a payment settles. A company names its own methods («Zelle», «ACH», the DGII's `02`); each
 * settles in one of these ways, which is what an authority's code is worked out from.
 */
export const PAYMENT_SETTLEMENT_KINDS = [
  'CASH',
  'BANK_TRANSFER',
  'CHECK',
  'CREDIT_CARD',
  'DEBIT_CARD',
  'CREDIT',
  'GIFT_CARD',
  'SWAP',
  'OTHER',
] as const;
export type PaymentSettlementKind = (typeof PAYMENT_SETTLEMENT_KINDS)[number];

/**
 * Whether it brings money in. A sale on credit has not been paid yet; a gift card and a barter
 * settle a sale with something other than money. A new kind does not compile until it is said here.
 */
const BRINGS_MONEY = {
  CASH: true,
  BANK_TRANSFER: true,
  CHECK: true,
  CREDIT_CARD: true,
  DEBIT_CARD: true,
  CREDIT: false,
  GIFT_CARD: false,
  SWAP: false,
  OTHER: true,
} as const satisfies Record<PaymentSettlementKind, boolean>;

/** What a receipt may say: it records money that came in. */
export type ReceiptSettlementKind = {
  [Kind in PaymentSettlementKind]: (typeof BRINGS_MONEY)[Kind] extends true ? Kind : never;
}[PaymentSettlementKind];

export function bringsMoney(kind: PaymentSettlementKind): kind is ReceiptSettlementKind {
  return BRINGS_MONEY[kind];
}

export const RECEIPT_SETTLEMENT_KINDS: readonly ReceiptSettlementKind[] = PAYMENT_SETTLEMENT_KINDS.filter(bringsMoney);

/** What a till takes: fewer ways than an invoice states, because the terminal does not say which card. */
export const TENDER_METHODS = ['cash', 'card', 'transfer', 'other'] as const;
export type TenderMethod = (typeof TENDER_METHODS)[number];

/** A till's tender as every other document names it. */
export const TENDER_SETTLEMENT: Readonly<Record<TenderMethod, PaymentSettlementKind>> = {
  cash: 'CASH',
  card: 'CREDIT_CARD',
  transfer: 'BANK_TRANSFER',
  other: 'OTHER',
};

/** What a document records of its payment: how it settled and, where the company named it, by which method. */
export interface PaymentStatement {
  kind: PaymentSettlementKind;
  /** The company's own method (`PaymentMethodRow.code`), or null where only the kind was stated. */
  code: string | null;
}

/** One of the company's payment methods (`GET /treasury/payment-methods`). */
export interface PaymentMethodRow {
  id: string;
  /** What documents record: `ACH`, `01`. Unique per company. */
  code: string;
  name: string;
  /** The name in the languages other than the books' — `name` is the record, in the books language. */
  nameTranslations?: LocalizedName;
  kind: PaymentSettlementKind;
  /** The authority's code for it, where the market has a catalogue. */
  fiscalCode: string | null;
  /** From an authority's fixed catalogue: not editable. */
  isSystem: boolean;
  isActive: boolean;
  sortOrder: number;
}
