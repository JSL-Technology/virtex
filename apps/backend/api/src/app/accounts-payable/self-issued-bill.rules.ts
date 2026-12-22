import { roundAmount, sumAmounts, toCents } from '../common/money';
import { BadRequestError } from '../i18n/localized.exception';
import { fiscalAuthorityOf, selfIssuedDocumentFor, TaxpayerType, validateTaxId, type MarketSelfIssuedPurchaseDocument } from '../markets';

/** The classifications of a supplier its authority knows as a taxpayer, and so who issues its own document. */
const REGISTERED_SUPPLIERS: ReadonlySet<string> = new Set([
  TaxpayerType.COMPANY,
  TaxpayerType.WITHHOLDING_AGENT,
  TaxpayerType.GOVERNMENT,
]);

/** What of a bill decides whether the company can back it with a document of its own. */
export interface SelfIssuedBillFacts {
  documentType: string;
  /** A number stated with the bill: none is, the number is drawn. */
  statedNumber?: string | null;
  modifiedNumber?: string | null;
  lines: ReadonlyArray<{ product: string; total: number; taxRate?: number | null; nature?: string | null }>;
  taxAmount: number;
  exciseAmount: number;
  otherTaxes: number;
  serviceCharge: number;
  goodsAmount: number;
  servicesAmount: number;
}

export interface SelfIssuedBillSupplier {
  name: string;
  taxId?: string | null;
  country?: string | null;
  taxpayerType?: string | null;
}

/**
 * Whether a purchase can be backed by a document the company issues itself (QA-01), refused with
 * what to correct otherwise. Checked when the bill is entered and again when it is submitted: a
 * draft's supplier can change after it was written.
 *
 * What is checked here is what the bill says and the document would have to repeat — the document
 * is built from the bill line by line, so a figure the bill keeps only as a total (a tax stated by
 * hand, an excise, a service charge) has no line to be declared on. The regime's own rules and
 * schema are checked by the regime, on the document itself, before the bill is posted.
 */
export function assertSelfIssuedBill(
  countryCode: string | null,
  bill: SelfIssuedBillFacts,
  supplier: SelfIssuedBillSupplier,
): MarketSelfIssuedPurchaseDocument {
  const authority = fiscalAuthorityOf(countryCode);
  const document = selfIssuedDocumentFor(countryCode, bill.documentType);
  if (!document) {
    throw new BadRequestError('einvoicing.self_issued_document_not_offered', { type: bill.documentType, authority });
  }
  const type = document.code;
  if (bill.statedNumber?.trim()) throw new BadRequestError('accounts_payable.self_issued_document_number_is_drawn', { type });
  if (bill.modifiedNumber?.trim()) throw new BadRequestError('accounts_payable.self_issued_document_modifies_nothing', { type });
  assertCounterparty(countryCode, document, supplier, authority);

  if (sumAmounts([bill.exciseAmount, bill.otherTaxes, bill.serviceCharge]) !== 0) {
    throw new BadRequestError('accounts_payable.self_issued_document_other_levies', { type });
  }
  if (document.carriesConsumptionTax) {
    const unstated = bill.lines.find((line) => line.taxRate === undefined || line.taxRate === null);
    if (unstated) throw new BadRequestError('accounts_payable.self_issued_document_line_rate_required', { type, line: unstated.product });
  } else if (bill.lines.some((line) => (line.taxRate ?? 0) > 0) || bill.taxAmount > 0) {
    throw new BadRequestError('accounts_payable.self_issued_document_exempt', { type });
  }
  // Declared line by line, so the bill's tax is the lines' and nothing else.
  const computed = sumAmounts(bill.lines.map((line) => roundAmount(line.total * (line.taxRate ?? 0))));
  if (toCents(bill.taxAmount) !== toCents(computed)) {
    throw new BadRequestError('accounts_payable.self_issued_document_tax_is_computed', { type, stated: bill.taxAmount, computed });
  }
  const services = sumAmounts(bill.lines.filter((line) => line.nature !== 'GOODS').map((line) => line.total));
  if (toCents(bill.servicesAmount) !== toCents(services)) {
    throw new BadRequestError('accounts_payable.self_issued_document_split_by_line', { type });
  }
  return document;
}

/** The supplier is one the document is for: unregistered at home, abroad, or whoever (minor expenses). */
function assertCounterparty(
  countryCode: string | null,
  document: MarketSelfIssuedPurchaseDocument,
  supplier: SelfIssuedBillSupplier,
  authority: string,
): void {
  const params = { type: document.code, supplier: supplier.name, authority };
  const home = (countryCode ?? '').toUpperCase();
  const established = (supplier.country ?? '').trim().toUpperCase();
  const accepts = document.acceptsCounterpartyTaxId ?? ((taxId: string) => validateTaxId(home, taxId, 'individual'));
  switch (document.counterparty) {
    case 'NONE':
      return;
    case 'FOREIGN':
      if (!established || established === home) throw new BadRequestError('accounts_payable.self_issued_document_supplier_not_abroad', params);
      return;
    case 'UNREGISTERED':
      if (established && established !== home) throw new BadRequestError('accounts_payable.self_issued_document_supplier_abroad', params);
      if (REGISTERED_SUPPLIERS.has(supplier.taxpayerType ?? '')) {
        throw new BadRequestError('accounts_payable.self_issued_document_supplier_registered', params);
      }
      if (!supplier.taxId || !accepts(supplier.taxId)) {
        throw new BadRequestError('accounts_payable.self_issued_document_supplier_personal_id', params);
      }
      return;
  }
}
