/**
 * What changes what is owed: a document on its own day, or its undoing on the day it was undone.
 * An advance and the money that settles an invoice are one receipt; what a note takes off is the note.
 */
export const OWED_MOVEMENT_KINDS = [
  'invoice',
  'invoice_void',
  'debit_note',
  'debit_note_void',
  'credit_note',
  'credit_note_void',
  'receipt',
  'receipt_void',
  'bill',
  'bill_void',
  'payment',
  'payment_void',
  'vendor_debit_note',
  'vendor_debit_note_void',
] as const;
export type OwedMovementKind = (typeof OWED_MOVEMENT_KINDS)[number];

/** One line of a statement of account. */
export interface StatementMovement {
  date: string;
  kind: OwedMovementKind;
  documentId: string;
  reference: string | null;
  /** Positive increases what is owed. */
  amount: number;
  /** What is owed after this line. */
  balance: number;
}

/** What a customer owes the company, or the company a supplier, and why. */
export interface PartnerStatement {
  partnerId: string;
  partnerName: string;
  currencyCode: string;
  /** Currencies the partner has documents in: a statement is one currency at a time. */
  currencies: string[];
  from: string;
  to: string;
  openingBalance: number;
  movements: StatementMovement[];
  /** Sum of increases and of decreases within the period. */
  totals: { increases: number; decreases: number };
  closingBalance: number;
}

/** One rung of the ageing ladder: days past due, `to` open-ended on the oldest. */
export interface AgingBucket {
  /** `'1-30'`, `'31-60'`, `'61-90'`, `'90+'`. */
  label: string;
  from: number;
  to: number | null;
  amount: number;
}

/** What is owed on a day, by how overdue it was that day. */
export interface AgingAmounts {
  /** Not yet due. */
  current: number;
  buckets: AgingBucket[];
  /** What is owed: `current` and every rung. */
  total: number;
  /**
   * What is owed the other way: documents that took off more than was left to pay. Goods returned
   * once they were paid for, or money received against an invoice dated later. No part of `total`.
   */
  inFavour: number;
}

export interface AgingRow extends AgingAmounts {
  partyId: string;
  partyName: string;
}

/** What is owed on a day, by customer or by supplier, beside what the ledger says that same day. */
export interface AgingReport {
  asOfDate: string;
  /** The currency every figure is in: the books'. */
  currencyCode: string;
  rows: AgingRow[];
  totals: AgingAmounts;
  /** The control account's balance in the general ledger, on the same day. */
  controlAccountBalance: number;
  /** `total − inFavour − controlAccountBalance`. Anything but zero needs investigating. */
  controlAccountDifference: number;
  /**
   * False when the report covers only some branches — a branch was asked for, or the reader is
   * limited to some. The general ledger has no branch dimension, so the control account only means
   * something for the whole company; a partial report must not present the gap between one store's
   * documents and the company's ledger as a difference to investigate.
   */
  coversWholeCompany: boolean;
  /** Documents in a currency with no rate on file for that day, held at the rate they were booked at. */
  unconvertedDocuments: number;
}
