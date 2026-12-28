import { CustomerPaymentStatus, InvoiceStatus, InvoiceType } from '@virtex/shared/types';

import type { OwedMovement } from '../../shared/database/owed-movements';
import { CancellationMode } from '../entities/invoice.entity';

/** Issued: a draft, or one voided before anybody issued it, was never owed. */
const ISSUED = `(i."status" <> '${InvoiceStatus.DRAFT}' AND (i."status" <> '${InvoiceStatus.VOID}' OR i."journal_entry_id" IS NOT NULL))`;

const document = {
  from: `"invoices" i`,
  party: `i."customer_id"`,
  branch: `i."branch_id"`,
  date: `i."issueDate"`,
  document: `i."id"`,
  reference: `COALESCE(i."fiscal_number", i."invoiceNumber")`,
  currency: `i."currency_code"`,
  undone: {
    // One that a credit note took off whole says «void» too, and what undid it is the note.
    when: `i."status" = '${InvoiceStatus.VOID}' AND i."cancellation_mode" IS DISTINCT FROM '${CancellationMode.CREDIT_NOTE}'`,
    entry: `i."cancellation_journal_entry_id"`,
    at: `i."voided_at"`,
  },
} satisfies Partial<OwedMovement>;

const issued = (type: InvoiceType): OwedMovement['where'] => ({ organization }) =>
  `i."organization_id" = ${organization} AND i."type" = '${type}' AND ${ISSUED}`;

const receipt = {
  kind: 'receipt',
  party: `p."customer_id"`,
  branch: `p."branch_id"`,
  date: `p."payment_date"`,
  document: `p."id"`,
  reference: `p."receipt_number"`,
  currency: `p."currency_code"`,
  undone: { when: `p."status" = '${CustomerPaymentStatus.VOID}'`, entry: `p."reversal_journal_entry_id"`, at: `p."voided_at"` },
} satisfies Partial<OwedMovement>;

/**
 * Everything that changes what a customer owes: what `restateInvoiceBalance` adds up for one invoice
 * today, with the day each part of it happened.
 */
export const RECEIVABLE_MOVEMENTS: readonly OwedMovement[] = [
  { ...document, kind: 'invoice', where: issued(InvoiceType.INVOICE), settles: `i."id"`, amount: `i."net_receivable"` },
  { ...document, kind: 'debit_note', where: issued(InvoiceType.DEBIT_NOTE), settles: `i."id"`, amount: `i."net_receivable"` },
  // Goods come back after they were paid for too, and then it is the company that owes.
  { ...document, kind: 'credit_note', where: issued(InvoiceType.CREDIT_NOTE), settles: `i."original_invoice_id"`, amount: `-i."net_receivable"` },
  {
    ...receipt,
    from: `"customer_payments" p JOIN "customer_payment_lines" l ON l."payment_id" = p."id"`,
    where: ({ organization }) => `p."organization_id" = ${organization}`,
    settles: `l."invoice_id"`,
    amount: `-l."amount"`,
  },
  {
    // Money the customer left on account, less what this receipt spent of it: owed on no invoice.
    ...receipt,
    from: `"customer_payments" p`,
    where: ({ organization }) => `p."organization_id" = ${organization} AND p."unapplied_amount" <> p."advance_applied_amount"`,
    settles: null,
    amount: `p."advance_applied_amount" - p."unapplied_amount"`,
  },
];
