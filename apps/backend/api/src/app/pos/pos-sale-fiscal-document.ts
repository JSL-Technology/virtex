import { netTenders } from '@virtex/shared/money';
import { internalNumberOf } from '@virtex/shared/offline-signing';
import { Invoice, InvoiceStatus, InvoiceType, PaymentMethod } from '../invoices/entities/invoice.entity';
import { InvoiceLineItem, TaxTreatment } from '../invoices/entities/invoice-line-item.entity';
import { fiscalDate } from '../shared/fiscal-clock';
import type { PosSale } from './entities/pos-sale.entity';
import type { PosSaleReturn } from './entities/pos-sale-return.entity';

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
  return Object.fromEntries(netTenders(payments, Number(sale.changeDue)).map(({ method, amount }) => [method, amount]));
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
 * - The buyer is the anonymous consumer, or the name the cashier keyed in; or, when the buyer gave
 *   their tax identifier, that buyer, whose document is then the market's taxpayer one.
 * - The date is the sale's own, in the tenant's zone: a sale transmitted after midnight keeps the
 *   day it was made.
 * - Prices are net of ITBIS, as on the ticket; a line at 0 % is exempt, the Dominican catalogue's
 *   «ITBIS Exento 0%».
 */
export function posSaleAsInvoice(sale: PosSale, timeZone: string, currencyCode: string): Invoice {
  const issueDate = fiscalDate(timeZone, sale.createdAt);
  const settlement = settlementOf(sale);
  const invoice = new Invoice();
  Object.assign(invoice, {
    id: sale.id,
    organizationId: sale.organizationId,
    branchId: sale.branchId,
    type: InvoiceType.INVOICE,
    status: InvoiceStatus.PAID,
    // A till sale is always paid for: the till has no delivery free of charge (F-07).
    consideration: 'ONEROUS',
    // The e-CF's NumeroFacturaInterna: alphanumeric, at most 20 characters.
    invoiceNumber: internalNumberOf(sale.id),
    fiscalNumber: sale.fiscalNumber,
    fiscalDocumentType: sale.fiscalDocumentType,
    fiscalSequence: sale.fiscalSequence,
    fiscalSeries: sale.fiscalSeries,
    // The authorisation's expiry the e-CF declares (`FechaVencimientoSecuencia`, QA-06).
    fiscalNumberExpiresAt: sale.fiscalNumberExpiresAt ?? null,
    fiscalAttributes: sale.fiscalAttributes ?? {},
    customerName: sale.customerName ?? '',
    // The number with the document the till resolved it as (L-8b).
    customerTaxId: sale.customerTaxId ?? null,
    customerTaxIdType: sale.customerTaxIdType ?? null,
    customerTaxIdCountry: sale.customerTaxIdCountry ?? null,
    customerAddress: null,
    issueDate,
    dueDate: issueDate,
    issuedAt: sale.createdAt,
    paymentMethod: settlement[0]?.method ?? PaymentMethod.CASH,
    subtotal: Number(sale.subtotal),
    tax: Number(sale.tax),
    total: Number(sale.total),
    serviceCharge: 0,
    taxWithheld: 0,
    incomeTaxWithheld: 0,
    // The till sells in the company's currency, at the rate of one: what its ticket states.
    currencyCode,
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
      // What the till charged on the line, as the ticket shows it: the e-CF declares that amount
      // and does not work it out again (audit 2026-12-13, I-01).
      taxableBase: Number(item.lineSubtotal) || 0,
      taxAmount: Number(item.lineTax) || 0,
      exciseAmount: 0,
    });
    return line;
  });
  return invoice;
}

/**
 * A till return as the fiscal-document pipeline reads a credit note: an `Invoice` of type
 * CREDIT_NOTE that is never saved, for the same reason as `posSaleAsInvoice`. Its number is the
 * return's own (DO: an E34); what it modifies travels beside it in the regime's context
 * (`modifies`), since the sale is not an invoice of this product.
 *
 * - The buyer is the sale's: the anonymous consumer, the name keyed in, or the taxpayer who gave
 *   their tax identifier (the note on a taxpayer document names them as it did).
 * - Dated the day of the return, in the tenant's zone.
 * - A late return (more than thirty days after the sale) refunds the price without the ITBIS
 *   (Reglamento 293-11, arts. 8 and 28; *Informe Técnico e-CF* §10): its lines carry no tax, and
 *   the e-CF's `IndicadorNotaCredito` says the note does not reduce the ITBIS.
 *   *Verificar en certificación* that the DGII accepts those lines with `IndicadorFacturacion` 4.
 */
export function posReturnAsInvoice(saleReturn: PosSaleReturn, sale: PosSale, timeZone: string, currencyCode: string): Invoice {
  const issueDate = fiscalDate(timeZone, saleReturn.createdAt);
  const invoice = new Invoice();
  Object.assign(invoice, {
    id: saleReturn.id,
    organizationId: saleReturn.organizationId,
    branchId: saleReturn.branchId,
    type: InvoiceType.CREDIT_NOTE,
    status: InvoiceStatus.CREDIT_NOTE,
    // The return of a till sale, which was paid for (F-07).
    consideration: 'ONEROUS',
    invoiceNumber: internalNumberOf(saleReturn.id),
    fiscalNumber: saleReturn.fiscalNumber,
    fiscalDocumentType: saleReturn.fiscalDocumentType,
    fiscalSequence: saleReturn.fiscalSequence,
    fiscalSeries: saleReturn.fiscalSeries,
    fiscalNumberExpiresAt: saleReturn.fiscalNumberExpiresAt ?? null,
    fiscalAttributes: saleReturn.fiscalAttributes ?? {},
    customerName: sale.customerName ?? '',
    // The number with the document the till resolved it as (L-8b).
    customerTaxId: sale.customerTaxId ?? null,
    customerTaxIdType: sale.customerTaxIdType ?? null,
    customerTaxIdCountry: sale.customerTaxIdCountry ?? null,
    customerAddress: null,
    issueDate,
    dueDate: issueDate,
    issuedAt: saleReturn.createdAt,
    paymentMethod: PAYMENT_METHOD_OF[saleReturn.refundMethod] ?? PaymentMethod.CASH,
    subtotal: Number(saleReturn.subtotal),
    tax: Number(saleReturn.tax),
    total: Number(saleReturn.total),
    serviceCharge: 0,
    taxWithheld: 0,
    incomeTaxWithheld: 0,
    // The till sells in the company's currency, at the rate of one: what its ticket states.
    currencyCode,
    exchangeRate: 1,
    originalInvoiceId: null,
    adjustmentReason: saleReturn.fullReturn && !saleReturn.late ? 'ANNULMENT' : 'GOODS_RETURN',
  });
  invoice.lineItems = (saleReturn.items ?? []).map((item, index) => {
    const taxed = !saleReturn.late && Number(item.taxRate) > 0;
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
      taxRate: taxed ? Number(item.taxRate) : 0,
      taxTreatment: taxed ? TaxTreatment.TAXED : TaxTreatment.EXEMPT,
      // The ITBIS the return refunds on the line (none when late), as the till recorded it (I-01).
      taxableBase: Number(item.lineSubtotal) || 0,
      taxAmount: taxed ? Number(item.lineTax) || 0 : 0,
      exciseAmount: 0,
    });
    return line;
  });
  return invoice;
}
