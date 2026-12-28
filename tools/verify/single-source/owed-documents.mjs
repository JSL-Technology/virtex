/**
 * What is still owed, by a customer or to a supplier, and how much of it is late.
 *
 * Twelve places decided it. The morning notice left debit notes out, the cash forecast paid bills
 * nobody had approved, the invoice list marked nothing late once it had been paid in part (FU-07);
 * and five wrote the balance, each with its own sum: a bounced cheque gave back what a credit note
 * had taken off (FU-54). What takes something off was then listed four times, and the ageing of a day
 * that had gone was made of the balances of today (audit 2026-12-28, SD-07): it is listed once, in
 * `RECEIVABLE_MOVEMENTS` and `PAYABLE_MOVEMENTS`.
 *
 * Caught: the two statuses written as a pair, the balance compared with zero or multiplied by a
 * rate beside a document, a balance assigned outside the two that restate it, and receipts, payments
 * or notes added up in SQL to know what is left.
 */
const API = 'apps/backend/api/src/app';
const PENDING_STATUS = String.raw`(?:InvoiceStatus\.PENDING|'Pending'|VendorBillStatus\.OPEN|'OPEN')`;
const PARTIAL_STATUS = String.raw`(?:InvoiceStatus\.PARTIALLY_PAID|'Partially Paid'|VendorBillStatus\.PARTIALLY_PAID|'PARTIALLY_PAID')`;
/** The two together and no third one: a longer list (what is posted, what can be voided) asks something else. */
const PAIR = new RegExp(
  String.raw`[\[(]\s*${PENDING_STATUS}\s*,\s*${PARTIAL_STATUS}\s*,?\s*[\])]|===\s*${PENDING_STATUS}\s*\|\|\s*[\w.$()]+\s*===\s*${PARTIAL_STATUS}|!==\s*${PENDING_STATUS}\s*&&\s*[\w.$()]+\s*!==\s*${PARTIAL_STATUS}`,
  'g',
);
/** What a receipt, a payment or a supplier's debit note took off, summed; what was withheld on them is a tax's. */
const SETTLED = /SUM\(\s*-?\s*\w+\."?amount"?\s*\)[^`;]{0,200}?\bFROM\s+"?(?:customer_payment_lines|vendor_payment|vendor_debit_note)\b/gi;
/** A file that knows invoices or bills; a bank account or a ledger account has a balance too. */
const ABOUT_DOCUMENTS = /\b(Invoice|VendorBill|invoices|vendor_bills)\b/;

export const rule = {
  id: 'owed-documents',
  owner: 'RECEIVABLES or PAYABLES on the server, isOwedInvoice, isOwedBill or isPastDue (@virtex/shared/types) elsewhere',
  roots: [API, 'apps/core/client-web/src/app', 'apps/pos/src'],
  extensions: ['.ts', '.html'],
  outside: [/\/shared\/database\/owed-documents\.ts$/, /\/contracts\/(?:receivable|payable)-movements\.ts$/, /\/database\/migrations\//, /\/invoices\/contracts\/invoice-balance\.contract\.ts$/, /\/accounts-payable\/vendor-bill-balance\.ts$/],
  pending: { [`${API}/consolidation/consolidation.service.ts`]: 'in the Accounting work' },
  *find({ code }) {
    for (const match of code.matchAll(PAIR)) yield { at: match.index, what: 'lists on its own the statuses in which a document is owed' };
    for (const match of code.matchAll(SETTLED)) {
      yield { at: match.index, what: 'adds up on its own what has been taken off a document', use: 'takenOff or standingOn of RECEIVABLES or PAYABLES' };
    }
    if (!ABOUT_DOCUMENTS.test(code)) return;
    for (const match of code.matchAll(/\b(?:invoice|inv|bill|document|doc|i|vb|b|d)\.(?:"?balance"?)\s*\)?\s*(?:(?:>|<=)\s*0(?![\d.])|\*)/g)) {
      yield { at: match.index, what: 'decides on its own whether a document is owed, or what it is worth in the books' };
    }
    for (const match of code.matchAll(/\b(?:invoice|bill|note|original|document)\w*\.balance\s*=[^=]/g)) {
      yield { at: match.index, what: 'writes the balance of a document', use: 'restateInvoiceBalance or restateBillBalance' };
    }
  },
};
