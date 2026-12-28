/**
 * The home page's data, as the server sends it and the client draws it.
 *
 * Facts, not sentences: which document, what happened to it, how much. The client writes the
 * sentence in the reader's language and knows which screen opens each kind of document. Both sides
 * key their tables by the lists below, so adding a document to one and not to the other does not
 * compile: vendor payments and quotes arrived for months with no sentence and nowhere to go.
 */

/** The documents whose changes the home page tells, by audited table. */
export const ACTIVITY_ENTITIES = [
  'invoices',
  'quotes',
  'customer_payments',
  'vendor_bills',
  'payment_batches',
  'journal_entries',
  'customers',
  'suppliers',
  'products',
  'workflow_definitions',
] as const;
export type ActivityEntity = (typeof ACTIVITY_ENTITIES)[number];

/** What was done to a record. Looking at it is not activity, and neither is signing in. */
export const ACTIVITY_ACTIONS = ['CREATE', 'UPDATE', 'DELETE'] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

/** Something that happened in this company. */
export interface OverviewActivity {
  id: string;
  entity: ActivityEntity;
  entityId: string;
  action: ActivityAction;
  /** The document's own number, where it has one: `FAC-00000003`. */
  reference: string | null;
  /** Who it was with, where the document names somebody. */
  counterparty: string | null;
  amount: number | null;
  currencyCode: string | null;
  /** Who did it. Null for the system's own postings. */
  actorName: string | null;
  /** ISO 8601. */
  timestamp: string;
}

/**
 * What falls due next. What is already late is not here: it is pending work, and the module inbox
 * counts it (`ModuleInbox`). The same overdue invoice used to be shown in both places.
 */
export const UPCOMING_KINDS = ['RECEIVABLE_DUE', 'PAYABLE_DUE', 'PERIOD_CLOSE'] as const;
export type UpcomingKind = (typeof UPCOMING_KINDS)[number];

export interface UpcomingEvent {
  id: string;
  kind: UpcomingKind;
  /** The invoice, bill or period it is about. The client knows the screen by the kind. */
  documentId: string;
  /** The day it falls due, `YYYY-MM-DD`. */
  date: string;
  reference: string | null;
  counterparty: string | null;
  amount: number | null;
  currencyCode: string | null;
}

/** The headline figures. Each one is sent only to who may read the documents it is made of. */
export const OVERVIEW_FIGURES = ['SALES_TODAY', 'RECEIVABLES', 'LOW_STOCK', 'CUSTOMERS'] as const;
export type OverviewFigureId = (typeof OVERVIEW_FIGURES)[number];

export interface OverviewFigure {
  id: OverviewFigureId;
  value: number;
  /**
   * The company's books currency when the value is money; null when it is a count, or while the
   * company has not chosen its currency yet.
   */
  currencyCode: string | null;
  /** Change against the comparable earlier moment, as a fraction. Null when there is none. */
  change: number | null;
  /** The second number that qualifies the first: open invoices, items already out of stock. */
  detail: number | null;
}
