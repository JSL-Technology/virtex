import { PaymentBatchStatus, VendorBillStatus, VendorDebitNoteStatus } from '@virtex/shared/types';

import type { OwedMovement } from '../../shared/database/owed-movements';

const POSTED = [VendorBillStatus.OPEN, VendorBillStatus.PARTIALLY_PAID, VendorBillStatus.PAID].map((status) => `'${status}'`).join(', ');

const ofTheBill = { settles: `b."id"`, party: `b."vendor_id"`, currency: `b."currency_code"` } satisfies Partial<OwedMovement>;

/**
 * Everything that changes what the company owes a supplier: what `restateBillBalance` adds up for one
 * bill today, with the day each part of it happened.
 */
export const PAYABLE_MOVEMENTS: readonly OwedMovement[] = [
  {
    ...ofTheBill,
    kind: 'bill',
    from: `"vendor_bills" b`,
    // Posted: one still waiting for approval, or voided before anybody posted it, is not owed.
    where: ({ organization }) =>
      `b."organization_id" = ${organization} AND (b."status" IN (${POSTED}) OR (b."status" = '${VendorBillStatus.VOID}' AND b."journal_entry_id" IS NOT NULL))`,
    branch: `b."branch_id"`,
    date: `b."date"`,
    document: `b."id"`,
    // By the number on the supplier's document — an NCF, a CFDI folio fiscal, an NF-e access key — or,
    // where its market's authority numbers nothing, by the supplier's own invoice number.
    reference: `COALESCE(b."supplier_fiscal_number", b."supplier_invoice_number")`,
    // Its total less what was withheld from the supplier: `billPayable`.
    amount: `b."total" - b."tax_withheld" - b."income_tax_withheld"`,
    undone: { when: `b."status" = '${VendorBillStatus.VOID}'`, entry: `b."reversal_journal_entry_id"`, at: `b."voided_at"` },
  },
  {
    ...ofTheBill,
    kind: 'payment',
    from: `"payment_batches" p JOIN "vendor_payment" l ON l."payment_batch_id" = p."id" JOIN "vendor_bills" b ON b."id" = l."vendor_bill_id"`,
    // Whatever its status: it is written, posted and paid in one transaction, and the bill is restated inside it.
    where: ({ organization }) => `p."organization_id" = ${organization}`,
    branch: `p."branch_id"`,
    date: `p."payment_date"`,
    document: `p."id"`,
    reference: `p."number"`,
    amount: `-l."amount"`,
    undone: { when: `p."status" = '${PaymentBatchStatus.VOID}'`, entry: `p."reversal_journal_entry_id"`, at: `p."voided_at"` },
  },
  {
    ...ofTheBill,
    kind: 'vendor_debit_note',
    from: `"vendor_debit_note" n JOIN "vendor_bills" b ON b."id" = n."vendor_bill_id"`,
    where: ({ organization }) => `n."organization_id" = ${organization}`,
    branch: `n."branch_id"`,
    date: `n."date"`,
    document: `n."id"`,
    reference: `n."number"`,
    amount: `-n."amount"`,
    undone: { when: `n."status" = '${VendorDebitNoteStatus.VOIDED}'`, entry: `n."reversal_journal_entry_id"`, at: `n."voided_at"` },
  },
];
