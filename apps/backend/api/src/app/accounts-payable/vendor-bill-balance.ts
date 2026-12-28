import type { EntityManager } from 'typeorm';
import { VendorBillStatus } from '@virtex/shared/types';

import { roundToCurrency } from '../common/money';
import { PAYABLES } from './contracts/payables.contract';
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
 * it made payable, less what has been taken off it (`PAYABLES.takenOff`).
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
  const taken = await PAYABLES.takenOff(manager, bill.organizationId, bill.id);
  bill.balance = roundToCurrency(Math.max(0, billPayable(bill) - taken.money - taken.notes), bill.currencyCode);
  bill.status =
    bill.balance === 0 ? VendorBillStatus.PAID : taken.money > 0 ? VendorBillStatus.PARTIALLY_PAID : VendorBillStatus.OPEN;
  if (bill.status !== VendorBillStatus.PAID) bill.paidAt = null;
}
