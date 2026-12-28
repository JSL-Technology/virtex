/**
 * When a document is still owed, and when it is overdue: for the server and the web client.
 *
 * Twelve places of the server and seven of the client decided it on their own. The daily notice left
 * out debit notes and said seven overdue invoices where the home page said twelve, and the invoice
 * list never marked one that was overdue and paid in part (audit 2026-12-27, FU-07).
 */

/** The statuses in which a customer owes an invoice or a debit note. */
export const OWED_INVOICE_STATUSES = ['Pending', 'Partially Paid'] as const;

/** The statuses in which the company owes a supplier's bill. */
export const OWED_BILL_STATUSES = ['OPEN', 'PARTIALLY_PAID'] as const;

/** A document that somebody owes, as either side holds it. */
export interface DocumentWithBalance {
  readonly status: string;
  readonly balance?: number | null;
}

/** The customer still owes some of it. */
export const isOwedInvoice = (invoice: DocumentWithBalance): boolean => isOwed(invoice, OWED_INVOICE_STATUSES);

/** The company still owes some of it. */
export const isOwedBill = (bill: DocumentWithBalance): boolean => isOwed(bill, OWED_BILL_STATUSES);

function isOwed(document: DocumentWithBalance, statuses: readonly string[]): boolean {
  return statuses.includes(document.status) && Number(document.balance ?? 0) > 0;
}

/**
 * Whether what fell due on `dueDate` is late on `today`: from the day after, and never on the day
 * itself. Both are calendar days, and `today` is the company's.
 */
export function isPastDue(dueDate: string, today: string): boolean {
  return dueDate.slice(0, 10) < today;
}
