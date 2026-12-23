import { Invoice, InvoiceStatus, InvoiceType, PaymentMethod } from '../invoices/entities/invoice.entity';
import { InvoiceLineItem, TaxTreatment } from '../invoices/entities/invoice-line-item.entity';
import { TaxpayerType } from '../markets';
import type { SelfIssuedPurchase } from '../contracts/fiscal-records/self-issued-purchase.contract';

/** The settlement kinds of a payment method, as an invoice names them (`payment_methods.kind`). */
const PAYMENT_METHODS: ReadonlySet<string> = new Set(Object.values(PaymentMethod));

/**
 * A purchase as the fiscal-document pipeline reads a document: an `Invoice` that is never saved, for
 * the document the company issues itself to back the purchase — a Dominican E41, E43 or E47 (QA-01).
 *
 * The bill already posted the expense, the tax credit and the withholdings, and moved the stock; an
 * invoice saved beside it would be a sale that never happened. So the document is built from the
 * purchase itself, through the same adapter as an invoice's, by presenting it in the shape the
 * adapter reads — the way a till sale is (`posSaleAsInvoice`). Nothing here is persisted.
 *
 * - The issuer is the company, as on every document it issues. The other party — the «buyer» of
 *   the shape — is the supplier, named the way its record names it: by its RNC or cédula on a 41, by
 *   its foreign identifier on a 47; a 43 names nobody, and the builder leaves that section out.
 * - The date is the purchase's own, a calendar date; the internal number, the purchase's id.
 * - Prices are net of the tax, as the purchase recorded them, and each line declares the tax the
 *   purchase computed for it; a line at 0 % is exempt.
 * - Settled on the day by the method it states, or on credit — due the day the purchase is due —
 *   where it states none.
 * - The withholdings are the purchase's: the 41 declares what the company withheld from the seller.
 */
export function purchaseAsInvoice(purchase: SelfIssuedPurchase, countryCode: string): Invoice {
  const paymentMethod =
    purchase.paymentKind && PAYMENT_METHODS.has(purchase.paymentKind) ? (purchase.paymentKind as PaymentMethod) : PaymentMethod.CREDIT;
  const counterparty = purchase.counterparty;
  // A supplier abroad whose record never said what its identifier is: it is a foreign one, and an
  // all-digits one must not be read as a taxpayer number of this market.
  const abroad = !!counterparty.country && counterparty.country.toUpperCase() !== countryCode.toUpperCase();
  const taxpayerType = abroad && !counterparty.documentType ? TaxpayerType.FOREIGN : counterparty.taxpayerType;
  const invoice = new Invoice();
  Object.assign(invoice, {
    id: purchase.id,
    organizationId: purchase.organizationId,
    branchId: purchase.branchId,
    type: InvoiceType.INVOICE,
    status: paymentMethod === PaymentMethod.CREDIT ? InvoiceStatus.PENDING : InvoiceStatus.PAID,
    // A purchase is paid for: there is no purchase free of charge to document.
    consideration: 'ONEROUS',
    // The e-CF's NumeroFacturaInterna: the issuer's own reference, alphanumeric, at most 20 characters.
    invoiceNumber: purchase.id.replace(/-/g, '').slice(0, 20).toUpperCase(),
    fiscalNumber: purchase.fiscalNumber,
    fiscalDocumentType: purchase.documentType,
    fiscalSequence: purchase.fiscalSequence,
    fiscalSeries: purchase.fiscalSeries,
    // The authorisation's expiry the document declares (`FechaVencimientoSecuencia`).
    fiscalNumberExpiresAt: purchase.fiscalNumberExpiresOn,
    // A buyer's document declares no income of the issuer (no `TipoIngresos` in its schema).
    fiscalAttributes: {},
    customerName: counterparty.name,
    customerTaxId: counterparty.taxId,
    customerTaxIdType: counterparty.documentType,
    // A supplier established abroad is identified by its own state's identifier even where the record
    // never said which state issued it: where it is established is what there is.
    customerTaxIdCountry: counterparty.documentCountry ?? (counterparty.documentType ? counterparty.country : null),
    customerCountry: counterparty.country,
    customerAddress: counterparty.address,
    customer: {
      companyName: counterparty.name,
      taxId: counterparty.taxId,
      identityDocumentTypeCode: counterparty.documentType,
      identityDocumentCountry: counterparty.documentCountry,
      taxpayerType,
      country: counterparty.country,
      email: counterparty.email,
      contactPerson: counterparty.contactPerson,
      phone: counterparty.phone,
    },
    issueDate: purchase.date,
    dueDate: purchase.dueDate,
    paymentMethod,
    subtotal: purchase.subtotal,
    tax: purchase.taxAmount,
    total: purchase.total,
    serviceCharge: 0,
    taxWithheld: purchase.taxWithheld,
    incomeTaxWithheld: purchase.incomeTaxWithheld,
    currencyCode: purchase.currencyCode,
    exchangeRate: purchase.exchangeRate,
    originalInvoiceId: null,
  });
  invoice.lineItems = purchase.lines.map((line, index) => {
    const item = new InvoiceLineItem();
    Object.assign(item, {
      sortOrder: index,
      productId: null,
      description: line.description,
      isService: line.nature === 'SERVICES',
      quantity: line.quantity,
      price: line.unitPrice,
      discountAmount: 0,
      documentDiscountAmount: 0,
      taxRate: line.taxRate,
      taxTreatment: line.taxRate > 0 ? TaxTreatment.TAXED : TaxTreatment.EXEMPT,
      taxableBase: line.total,
      taxAmount: line.taxAmount,
      exciseAmount: 0,
    });
    return item;
  });
  return invoice;
}
