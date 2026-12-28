import type { EntityManager } from 'typeorm';
import { InvoiceStatus } from '@virtex/shared/types';

import { roundToCurrency } from '../../common/money';
import { Invoice } from '../entities/invoice.entity';
import { RECEIVABLES } from './receivables.contract';

/**
 * What an invoice owes, and the status that goes with it, from the documents that settle it: what it
 * asked for, less what has been taken off it (`RECEIVABLES.takenOff`, the same movements that say what
 * was owed on any day that has gone).
 *
 * The only place that writes the balance of an issued invoice; the caller saves it, with the invoice
 * locked and the document that changes it already in the database. Each service used to add or
 * subtract its own part. A bounced cheque brought back what a note had credited, a voided receipt
 * revived an annulled invoice, and a rejected note took the tax withheld off twice (audit 2026-12-27,
 * FU-54).
 */
export async function restateInvoiceBalance(manager: EntityManager, invoice: Invoice): Promise<void> {
  if (invoice.status === InvoiceStatus.VOID) {
    invoice.balance = 0;
    return;
  }
  const taken = await RECEIVABLES.takenOff(manager, invoice.organizationId, invoice.id);
  invoice.balance = roundToCurrency(
    // A note may credit more than is left to collect: the excess is not a debt of the customer.
    Math.max(0, Number(invoice.netReceivable) - taken.money - taken.notes),
    invoice.currencyCode,
  );
  invoice.status =
    invoice.balance === 0 ? InvoiceStatus.PAID : taken.money > 0 ? InvoiceStatus.PARTIALLY_PAID : InvoiceStatus.PENDING;
}
