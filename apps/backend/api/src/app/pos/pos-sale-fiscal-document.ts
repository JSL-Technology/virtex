import { roundAmount, sumAmounts } from '../common/money';
import { Invoice, InvoiceStatus, InvoiceType, PaymentMethod } from '../invoices/entities/invoice.entity';
import { InvoiceLineItem, TaxTreatment } from '../invoices/entities/invoice-line-item.entity';
import { fiscalDate } from '../shared/fiscal-clock';
import type { PosSale } from './entities/pos-sale.entity';

/** The methods a till records a tender under. */
export const TENDER_METHODS = ['cash', 'card', 'transfer', 'other'] as const;
export type TenderMethod = (typeof TENDER_METHODS)[number];
/** What a sale from before tenders were recorded may have named its cash as. */
export const CASH_METHODS = new Set(['cash', 'efectivo', 'dinheiro']);

/**
 * What a sale put in each channel, net of change. A sale from before tenders were recorded counts
 * whole under the method it named (cash when it named none).
 */
export function tenderBreakdown(
  sale: Pick<PosSale, 'payments' | 'paymentMethod' | 'total' | 'changeDue'>,
): Partial<Record<TenderMethod, number>> {
  const payments = sale.payments ?? [];
  if (payments.length === 0) {
    const method = sale.paymentMethod?.toLowerCase() ?? null;
    const key: TenderMethod =
      method === null || CASH_METHODS.has(method)
        ? 'cash'
        : (TENDER_METHODS as readonly string[]).includes(method)
          ? (method as TenderMethod)
          : 'other';
    return { [key]: Number(sale.total) };
  }
  const out: Partial<Record<TenderMethod, number>> = {};
  for (const payment of payments) {
    out[payment.method] = sumAmounts([out[payment.method] ?? 0, Number(payment.amount)]);
  }
  // The change came out of the cash.
  if (Number(sale.changeDue) > 0) out.cash = roundAmount((out.cash ?? 0) - Number(sale.changeDue));
  return out;
}

/** A tender as the invoice's payment methods name it, for the authority's payment-form codes. */
const PAYMENT_METHOD_OF: Readonly<Record<TenderMethod, PaymentMethod>> = {
  cash: PaymentMethod.CASH,
  card: PaymentMethod.CREDIT_CARD,
  transfer: PaymentMethod.BANK_TRANSFER,
  other: PaymentMethod.OTHER,
};

/** How a till sale was settled, by method, net of change: the e-CF's `TablaFormasPago`. */
export function settlementOf(sale: Pick<PosSale, 'payments' | 'paymentMethod' | 'total' | 'changeDue'>): Array<{ method: PaymentMethod; amount: number }> {
  return Object.entries(tenderBreakdown(sale))
    .filter(([, amount]) => (amount ?? 0) > 0)
    .map(([method, amount]) => ({ method: PAYMENT_METHOD_OF[method as TenderMethod], amount: amount as number }));
}

/**
 * A till sale as the fiscal-document pipeline reads a sale: an `Invoice` that is never saved
 * (audit 2026-12-10, C-06).
 *
 * The till already posted the sale's revenue, tax and cost, moved its stock and filled the drawer;
 * an invoice saved beside it would do all of that again and appear twice in the 607. So the e-CF is
 * built from the sale itself, through the same adapter as an invoice's, by presenting the sale in
 * the shape the adapter reads. Nothing here is persisted.
 *
 * - The buyer is the anonymous consumer, or the name the cashier keyed in: a till does not take a
 *   buyer's RNC, so its document is always a consumo (E32), never a crédito fiscal.
 * - The date is the sale's own, in the tenant's zone: a sale transmitted after midnight keeps the
 *   day it was made.
 * - Prices are net of ITBIS, as on the ticket; a line at 0 % is exempt, the Dominican catalogue's
 *   «ITBIS Exento 0%».
 */
export function posSaleAsInvoice(sale: PosSale, timeZone: string): Invoice {
  const issueDate = fiscalDate(timeZone, sale.createdAt);
  const settlement = settlementOf(sale);
  const invoice = new Invoice();
  Object.assign(invoice, {
    id: sale.id,
    organizationId: sale.organizationId,
    branchId: sale.branchId,
    type: InvoiceType.INVOICE,
    status: InvoiceStatus.PAID,
    // The e-CF's NumeroFacturaInterna: alphanumeric, at most 20 characters.
    invoiceNumber: sale.id.replace(/-/g, '').slice(0, 20).toUpperCase(),
    fiscalNumber: sale.fiscalNumber,
    fiscalDocumentType: sale.fiscalDocumentType,
    fiscalSequence: sale.fiscalSequence,
    fiscalSeries: sale.fiscalSeries,
    customerName: sale.customerName ?? '',
    customerTaxId: null,
    customerAddress: null,
    issueDate,
    dueDate: issueDate,
    issuedAt: sale.createdAt,
    paymentMethod: settlement[0]?.method ?? PaymentMethod.CASH,
    subtotal: Number(sale.subtotal),
    taxAmount: Number(sale.tax),
    total: Number(sale.total),
    serviceCharge: 0,
    taxWithheld: 0,
    incomeTaxWithheld: 0,
    currencyCode: 'DOP',
    exchangeRate: 1,
    originalInvoiceId: null,
  });
  invoice.lineItems = (sale.items ?? []).map((item, index) => {
    const line = new InvoiceLineItem();
    Object.assign(line, {
      sortOrder: index,
      productId: item.productId,
      description: item.productName,
      isService: item.isService === true,
      quantity: Number(item.quantity),
      price: Number(item.price),
      discountAmount: 0,
      documentDiscountAmount: 0,
      taxRate: Number(item.taxRate) || 0,
      taxTreatment: Number(item.taxRate) > 0 ? TaxTreatment.TAXED : TaxTreatment.EXEMPT,
      exciseAmount: 0,
    });
    return line;
  });
  return invoice;
}
