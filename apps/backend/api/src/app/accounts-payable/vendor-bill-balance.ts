import type { EntityManager } from 'typeorm';
import { VendorBillStatus } from '@virtex/shared/types';

import { roundToCurrency } from '../common/money';
import { VendorBill } from './entities/vendor-bill.entity';

/** What a posted bill made payable to the supplier: its total less what was withheld from them. */
export function billPayable(
  bill: Pick<VendorBill, 'total' | 'taxWithheld' | 'incomeTaxWithheld' | 'currencyCode'>,
): number {
  return roundToCurrency(
    Number(bill.total) - Number(bill.taxWithheld ?? 0) - Number(bill.incomeTaxWithheld ?? 0),
    bill.currencyCode,
  );
}

/**
 * What a posted bill owes, and the status that goes with it, from the documents that settle it: what
 * it made payable, less its standing payments and its standing debit notes.
 *
 * The only place that writes the balance of a posted bill; the caller saves it, with the bill locked
 * and the document that changes it already in the database. As invoices do (`restateInvoiceBalance`):
 * each service used to add or subtract its own part, and a bill was «partially paid» or not depending
 * on which of its documents had been undone last (audit 2026-12-27, FU-54).
 */
export async function restateBillBalance(manager: EntityManager, bill: VendorBill): Promise<void> {
  if (bill.status === VendorBillStatus.VOID) {
    bill.balance = 0;
    return;
  }
  const [settled] = (await manager.query(
    `SELECT
       -- What a payment takes off the bill, withholdings and discount included.
       COALESCE((SELECT SUM(p."amount")
                   FROM "vendor_payment" p JOIN "payment_batches" b ON b."id" = p."payment_batch_id"
                  WHERE p."vendor_bill_id" = $1 AND b."status" <> 'VOID'), 0) AS paid,
       COALESCE((SELECT SUM(n."amount") FROM "vendor_debit_note" n
                  WHERE n."vendor_bill_id" = $1 AND n."status" <> 'VOIDED'), 0) AS debited`,
    [bill.id],
  )) as { paid: string; debited: string }[];
  const paid = Number(settled.paid);
  bill.balance = roundToCurrency(Math.max(0, billPayable(bill) - paid - Number(settled.debited)), bill.currencyCode);
  bill.status =
    bill.balance === 0 ? VendorBillStatus.PAID : paid > 0 ? VendorBillStatus.PARTIALLY_PAID : VendorBillStatus.OPEN;
  if (bill.status !== VendorBillStatus.PAID) bill.paidAt = null;
}
