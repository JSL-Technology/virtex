import type { EntityManager } from 'typeorm';
import { InvoiceStatus, InvoiceType } from '@virtex/shared/types';

import { roundToCurrency } from '../../common/money';
import { Invoice } from '../entities/invoice.entity';

/**
 * What an invoice owes, and the status that goes with it, from the documents that settle it: what it
 * asked for, less what its standing receipts took off, less what its standing credit notes credited.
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
  const [settled] = (await manager.query(
    `SELECT
       -- What a line takes off the invoice, withholdings and discount included.
       COALESCE((SELECT SUM(l."amount")
                   FROM "customer_payment_lines" l JOIN "customer_payments" p ON p."id" = l."payment_id"
                  WHERE l."invoice_id" = $1 AND p."status" <> 'VOID'), 0) AS collected,
       COALESCE((SELECT SUM(n."net_receivable") FROM "invoices" n
                  WHERE n."organization_id" = $2 AND n."original_invoice_id" = $1
                    AND n."type" = $3 AND n."status" <> 'Void'), 0) AS credited`,
    [invoice.id, invoice.organizationId, InvoiceType.CREDIT_NOTE],
  )) as { collected: string; credited: string }[];
  const collected = Number(settled.collected);
  invoice.balance = roundToCurrency(
    // A note may credit more than is left to collect: the excess is not a debt of the customer.
    Math.max(0, Number(invoice.netReceivable) - collected - Number(settled.credited)),
    invoice.currencyCode,
  );
  invoice.status =
    invoice.balance === 0 ? InvoiceStatus.PAID : collected > 0 ? InvoiceStatus.PARTIALLY_PAID : InvoiceStatus.PENDING;
}
