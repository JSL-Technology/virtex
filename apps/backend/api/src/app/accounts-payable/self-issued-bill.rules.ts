import { allocate, roundAmount, sumAmounts, toCents } from '../common/money';
import { BadRequestError } from '../i18n/localized.exception';
import { fiscalAuthorityOf, selfIssuedDocumentFor, statedDocumentServes, TaxpayerType, type MarketSelfIssuedPurchaseDocument, type StatedDocument } from '../markets';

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
  lines: ReadonlyArray<{
    product: string;
    total: number;
    taxRate?: number | null;
    /** The tax declared on the line; the one its rate yields when absent. */
    taxAmount?: number;
    nature?: string | null;
  }>;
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
  /** The document the number is and who issued it, as the bill froze them (L-8c). */
  documentType?: string | null;
  documentCountry?: string | null;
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
  const computed = sumAmounts(bill.lines.map((line) => line.taxAmount ?? roundAmount(line.total * (line.taxRate ?? 0))));
  if (toCents(bill.taxAmount) !== toCents(computed)) {
    throw new BadRequestError('accounts_payable.self_issued_document_tax_is_computed', { type, stated: bill.taxAmount, computed });
  }
  const services = sumAmounts(bill.lines.filter((line) => line.nature !== 'GOODS').map((line) => line.total));
  if (toCents(bill.servicesAmount) !== toCents(services)) {
    throw new BadRequestError('accounts_payable.self_issued_document_split_by_line', { type });
  }
  return document;
}

/** A bill's line with the tax the document declares on it. */
export type TaxedLine<Line> = Line & { taxAmount: number };

/** Each line with the tax its own rate yields. */
export function withLineTax<Line extends { total: number; taxRate?: number | null }>(lines: readonly Line[]): TaxedLine<Line>[] {
  return lines.map((line) => ({ ...line, taxAmount: roundAmount(Number(line.total) * Number(line.taxRate ?? 0)) }));
}

/**
 * The lines of a purchase documented on paper, each with the rate and the tax its electronic
 * document declares.
 *
 * The bill of a pre-printed comprobante could be entered with its tax as a total, which its paper
 * form allows; the e-CF that replaces it declares the tax line by line. Where no line states a rate
 * there is one answer or none: exempt, if the bill charges no tax, or the single rate that yields the
 * bill's tax from its net, line by line or as a whole. The tax worked out on the whole can differ by
 * cents from the lines' roundings, so the bill's own figure is what is divided among them. Anything
 * else is left unstated, and refused by {@link assertSelfIssuedBill} naming the line.
 */
export function withStatedTax<Line extends { total: number; taxRate?: number | null }>(
  lines: readonly Line[],
  taxAmount: number,
  currencyCode: string,
): TaxedLine<Line>[] {
  const stated = (rate: number) => withLineTax(lines.map((line) => ({ ...line, taxRate: line.taxRate ?? rate })));
  if (toCents(taxAmount) === 0) return stated(0);
  const net = sumAmounts(lines.map((line) => Number(line.total)));
  if (net <= 0 || lines.some((line) => line.taxRate !== undefined && line.taxRate !== null)) return withLineTax(lines);
  // To the hundredth of a point, the finest a rate is written to.
  const rate = roundAmount(taxAmount / net, 4);
  const byLine = stated(rate);
  if (toCents(sumAmounts(byLine.map((line) => line.taxAmount))) === toCents(taxAmount)) return byLine;
  if (toCents(net * rate) !== toCents(taxAmount)) return withLineTax(lines);
  const shares = allocate(taxAmount, lines.map((line) => Number(line.total)), currencyCode);
  return byLine.map((line, index) => ({ ...line, taxAmount: shares[index] }));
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
  const accepts =
    document.acceptsCounterpartyDocument ?? ((stated: StatedDocument) => statedDocumentServes(home, stated, 'individual'));
  const stated: StatedDocument = {
    taxId: supplier.taxId ?? null,
    type: supplier.documentType ?? null,
    country: supplier.documentCountry ?? null,
  };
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
      if (!supplier.taxId || !accepts(stated)) {
        throw new BadRequestError('accounts_payable.self_issued_document_supplier_personal_id', params);
      }
      return;
  }
}
