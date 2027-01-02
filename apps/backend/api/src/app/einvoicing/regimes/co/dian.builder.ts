import * as crypto from 'crypto';
import * as xmlbuilder from 'xmlbuilder';
import { Invoice } from '../../../invoices/entities/invoice.entity';
import { Organization } from '../../../organizations/entities/organization.entity';
import { roundToCurrency } from '../../../common/money';
import { BadRequestError } from '../../../i18n/localized.exception';
import { fiscalNumber, issuedDocumentType } from '../fiscal-number';
import { issuerRegimeDocumentCode, regimeBuyerDocument } from '../buyer-document';
import type { DocumentBuyer } from '../document-buyer';
import { TaxpayerKind, buyerFiscalFieldProblems, buyerFiscalFieldsFor, type FiscalFieldSpec } from '../../../markets';
import { ModifiedDocumentReference, requiredNumber, requiredReasonCode } from '../modified-document';

/**
 * Colombia — factura electrónica DIAN, UBL 2.1.
 *
 * ## The CUFE
 *
 * The *Código Único de Factura Electrónica* is what makes a Colombian invoice identifiable: a
 * SHA-384 over a fixed concatenation of the invoice's own fields and the taxpayer's technical key,
 * which the DIAN recomputes and compares. It is not a random identifier and it is not assigned by
 * the authority — the issuer computes it, and an invoice whose CUFE does not reproduce is rejected
 * regardless of how correct the rest of it is.
 *
 * The concatenation below follows the DIAN's technical annex: number, date, time, subtotal, three
 * tax codes with their bases and values, total, issuer NIT, receiver document, technical key and
 * environment.
 *
 * *Verificar con contabilidad/legal*: the DIAN revises the annex (this follows 1.8), and the
 * `ClaveTecnica` is issued per resolution and per taxpayer — it is configuration, never a constant.
 * Before filing, the CUFE this produces must be checked against the DIAN's own validator for one
 * document; a CUFE computed over a stale field order fails validation with a message about the
 * CUFE and nothing else.
 *
 * ## Numbering
 *
 * A Colombian invoice number is not free: the DIAN authorises a prefix and a numeric range by
 * resolution, and the document carries the resolution number and the range it was drawn from. That
 * lives with the fiscal numbering the product already does for the Dominican NCF, which is the
 * same shape of problem.
 */
export interface DianBuildInput {
  invoice: Invoice;
  organization: Organization;
  /** The buyer as the document froze them (L-8b2). */
  buyer: DocumentBuyer;
  /** Set on a nota crédito/débito: the document it corrects, and the DIAN's concepto for why. */
  modifies?: ModifiedDocumentReference | null;
  /** Issued with the invoicing resolution; secret, and per taxpayer. */
  technicalKey: string;
  /** `1` producción, `2` pruebas. The CUFE differs between them, deliberately. */
  environment: '1' | '2';
  /** The authorising resolution, which the document must carry. */
  resolution: { number: string; prefix: string; from: string; to: string; validUntil: string };
  /** What the company's RUT records, resolved from its fiscal profile by the market's rule (L-8b3e). */
  issuer: DianPartyTaxProfile;
}

/**
 * What a party's `cac:PartyTaxScheme` states beyond its name and document (Anexo técnico 1.9):
 * its responsibilities (`cbc:TaxLevelCode`, FAJ26 and FAK26, table 13.2.6.1) and the tax it is
 * responsible for (`cac:TaxScheme`, FAJ39–41 and FAK39–41, table 13.2.6.2).
 */
export interface DianPartyTaxProfile {
  /** The codes its RUT records; `R-99-PN` alone when it holds none of the others. */
  responsibilities: readonly string[];
  /** The code of table 13.2.6.2 and the `cbc:Name` the table gives it. */
  taxScheme: { id: string; name: string };
}

/**
 * A party's tax profile from its answers to the market's fields (`responsabilidadesFiscales`,
 * `tributo`), once the market's rule has accepted them: the name of the tax scheme is the one the
 * market's own option gives its code, so the code and the name can never disagree. Null when the
 * answers do not name them.
 */
export function partyTaxProfileOf(
  fields: readonly FiscalFieldSpec[],
  answers: Readonly<Record<string, string>>,
): DianPartyTaxProfile | null {
  const responsibilities = (answers['responsabilidadesFiscales'] ?? '')
    .split(',')
    .map((code) => code.trim())
    .filter(Boolean);
  const id = answers['tributo']?.trim();
  const scheme = fields.find((field) => field.key === 'tributo')?.options?.find((option) => option.code === id);
  if (!responsibilities.length || !scheme) return null;
  return { responsibilities, taxScheme: { id: scheme.code, name: scheme.label } };
}

export class DianBuilder {
  /** The CUFE, and the UBL document that carries it. */
  build(input: DianBuildInput): { xml: string; cufe: string } {
    this.assertIssuable(input);
    const cufe = this.cufe(input);
    return { xml: this.ubl(input, cufe), cufe };
  }

  /**
   * `01` factura de venta nacional, `91` nota crédito, `92` nota débito.
   *
   * The authority's type the document was numbered as — recorded at issuance by the market's own
   * rule (`markets/<cc>/documents.ts`), never decided again here: two copies of the rule is how a
   * document ends up numbered from one range and built as another type.
   */
  documentType(invoice: Invoice): string {
    return issuedDocumentType(invoice, ['01', '91', '92']);
  }

  /**
   * `SHA-384(NumFac + FecFac + HorFac + ValFac + CodImp1 + ValImp1 + CodImp2 + ValImp2 +
   * CodImp3 + ValImp3 + ValTot + NitOFE + NumAdq + ClTec + TipoAmb)`.
   *
   * The three tax slots are fixed: `01` IVA, `04` INC, `03` ICA, each with its accumulated value,
   * and a tax the invoice does not bear contributes `0.00` rather than being omitted. Omitting it
   * shifts every following field and produces a different hash — which is why they are written out
   * explicitly here rather than assembled from whatever taxes happen to be present.
   */
  cufe(input: DianBuildInput): string {
    const { invoice } = input;
    const currency = invoice.currencyCode ?? 'COP';
    const amount = (value: number) => roundToCurrency(value, currency).toFixed(2);

    const parts = [
      // NumFac is the AUTHORISED number, not the internal one: the DIAN recomputes the CUFE from
      // the number it granted, and a CUFE over `FAC-1` reproduces nothing.
      fiscalNumber(invoice),
      this.date(invoice.issueDate),
      this.time(invoice.issueDate),
      amount(invoice.subtotal),
      '01',
      amount(invoice.tax ?? 0),
      '04',
      amount(invoice.excise ?? 0),
      '03',
      // ICA is municipal and withheld rather than charged on the document; zero unless the tenant
      // has configured a regime that charges it, which the withholding resolver decides.
      amount(0),
      amount(invoice.total),
      (input.organization.taxId ?? '').replace(/\D/g, ''),
      (input.buyer.identity?.taxId ?? '').replace(/\D/g, ''),
      input.technicalKey,
      input.environment,
    ];

    return crypto.createHash('sha384').update(parts.join(''), 'utf8').digest('hex');
  }

  private ubl(input: DianBuildInput, cufe: string): string {
    const { invoice, organization, buyer } = input;
    const currency = invoice.currencyCode ?? 'COP';
    const amount = (value: number) => roundToCurrency(value, currency).toFixed(2);
    const type = this.documentType(invoice);

    // A nota crédito and a nota débito are UBL documents of their own — `CreditNote` and
    // `DebitNote`, each with its own namespace, its own type-code element and its own line
    // element. They used to be written as an `Invoice` with a note's type code inside, which no
    // validator accepts.
    const document = DOCUMENTS[type] ?? DOCUMENTS['01'];

    const root = xmlbuilder
      .create(document.root, { encoding: 'UTF-8' })
      .att('xmlns', document.ns)
      .att('xmlns:cac', CAC_NS)
      .att('xmlns:cbc', CBC_NS)
      .att('xmlns:ext', EXT_NS);

    // The DIAN's own extensions ride here: `DianExtensions` carries the software provider's
    // signature and the authorisation, and `UBLExtension` is where the XAdES signature is placed.
    const extensions = root.ele('ext:UBLExtensions');
    const dian = extensions.ele('ext:UBLExtension').ele('ext:ExtensionContent').ele('sts:DianExtensions', {
      'xmlns:sts': STS_NS,
    });
    const control = dian.ele('sts:InvoiceControl');
    control.ele('sts:InvoiceAuthorization', {}, input.resolution.number);
    const authPeriod = control.ele('sts:AuthorizationPeriod');
    authPeriod.ele('cbc:EndDate', {}, input.resolution.validUntil);
    const range = control.ele('sts:AuthorizedInvoices');
    range.ele('sts:Prefix', {}, input.resolution.prefix);
    range.ele('sts:From', {}, input.resolution.from);
    range.ele('sts:To', {}, input.resolution.to);
    dian.ele('sts:InvoiceSource').ele('cbc:IdentificationCode', { listAgencyID: '6' }, 'CO');
    // The placeholder the signature is appended into; empty until `seal` runs.
    extensions.ele('ext:UBLExtension').ele('ext:ExtensionContent');

    root.ele('cbc:UBLVersionID', {}, '2.1');
    root.ele('cbc:CustomizationID', {}, '10');
    root.ele('cbc:ProfileID', {}, 'DIAN 2.1');
    root.ele('cbc:ProfileExecutionID', {}, input.environment);
    root.ele('cbc:ID', {}, fiscalNumber(invoice));
    root.ele('cbc:UUID', { schemeName: 'CUFE-SHA384' }, cufe);
    root.ele('cbc:IssueDate', {}, this.date(invoice.issueDate));
    root.ele('cbc:IssueTime', {}, this.time(invoice.issueDate));
    // `01` factura de venta nacional; `91` nota crédito; `92` nota débito, each under the element
    // its own UBL document declares.
    root.ele(document.typeCode, {}, type);
    root.ele('cbc:DocumentCurrencyCode', {}, currency);
    root.ele('cbc:LineCountNumeric', {}, String((invoice.lineItems ?? []).length));

    // Both the document type (`schemeName`) and the persona jurídica/natural axis
    // (`AdditionalAccountID`) are what the document froze of its buyer, never a constant and never
    // a guess (L-8b2): the code the catalogue gives the buyer's document — a Dominican RNC is a
    // foreign NIT (`50`), not a Colombian one with its last digit split off — and the kind the
    // buyer stated. The issuer's type is the code of the market's fiscal identifier, the NIT an
    // obligado registers with, and its kind the one the company states with it.
    const { country } = organization;
    this.party(
      root.ele('cac:AccountingSupplierParty'),
      organization.legalName,
      organization.taxId,
      this.issuerAccountType(organization),
      issuerRegimeDocumentCode('dian', country),
      input.issuer,
    );

    const buyerDocument = regimeBuyerDocument('dian', country, buyer);
    if (!buyerDocument) {
      throw new BadRequestError('einvoicing.co.customer_customer_has_no_identification_document', { customer: buyer.name });
    }
    this.party(
      root.ele('cac:AccountingCustomerParty'),
      buyer.name,
      buyerDocument.taxId,
      this.buyerAccountType(buyer),
      buyerDocument.code,
      this.buyerTaxProfile(buyer),
    );

    if (roundToCurrency(invoice.tax ?? 0, currency) > 0) {
      const taxTotal = root.ele('cac:TaxTotal');
      taxTotal.ele('cbc:TaxAmount', { currencyID: currency }, amount(invoice.tax ?? 0));
      const subtotal = taxTotal.ele('cac:TaxSubtotal');
      subtotal.ele('cbc:TaxableAmount', { currencyID: currency }, amount(invoice.taxedTotal ?? invoice.subtotal));
      subtotal.ele('cbc:TaxAmount', { currencyID: currency }, amount(invoice.tax ?? 0));
      const category = subtotal.ele('cac:TaxCategory');
      category.ele('cbc:Percent', {}, this.headlineRate(invoice));
      category.ele('cac:TaxScheme').ele('cbc:ID', {}, '01').up().ele('cbc:Name', {}, 'IVA');
    }

    // ── A nota crédito is only intelligible beside the document it corrects ──────────────
    //
    // The DIAN asks for both halves and rejects a note that carries neither: `DiscrepancyResponse`
    // says WHY (its concepto de corrección, from the market's own table), and `BillingReference`
    // says WHICH document — by the number the DIAN authorised and by that document's CUFE, which
    // is how the DIAN ties the two together.
    //
    // *Verificar con contabilidad/legal*: the conceptos are the DIAN's catálogo of «conceptos de
    // corrección» (anexo técnico 1.8); `markets/co/documents.ts` declares the code for each reason
    // and that mapping is what to confirm before filing.
    if (input.modifies) {
      const modifiedNumber = requiredNumber(input.modifies);
      const discrepancy = root.ele('cac:DiscrepancyResponse');
      discrepancy.ele('cbc:ReferenceID', {}, modifiedNumber);
      discrepancy.ele('cbc:ResponseCode', {}, requiredReasonCode(input.modifies, invoice.adjustmentReason ?? 'OTHER'));
      discrepancy.ele('cbc:Description', {}, input.modifies.reasonText ?? '');

      const reference = root.ele('cac:BillingReference').ele('cac:InvoiceDocumentReference');
      reference.ele('cbc:ID', {}, modifiedNumber);
      // The CUFE of the referenced invoice, where the product transmitted it and recorded what the
      // DIAN computed. Absent on an invoice issued before it was transmitted: the element is left
      // out rather than filled with something that is not a CUFE.
      if (input.modifies.documentKey) {
        reference.ele('cbc:UUID', { schemeName: 'CUFE-SHA384' }, input.modifies.documentKey);
      }
      reference.ele('cbc:IssueDate', {}, input.modifies.issueDate);
    }

    const monetary = root.ele('cac:LegalMonetaryTotal');
    monetary.ele('cbc:LineExtensionAmount', { currencyID: currency }, amount(invoice.subtotal));
    monetary.ele('cbc:TaxExclusiveAmount', { currencyID: currency }, amount(invoice.taxedTotal ?? invoice.subtotal));
    monetary.ele('cbc:TaxInclusiveAmount', { currencyID: currency }, amount(invoice.total));
    monetary.ele('cbc:PayableAmount', { currencyID: currency }, amount(invoice.total));

    for (const [index, line] of (invoice.lineItems ?? []).entries()) {
      const invoiceLine = root.ele(document.line);
      invoiceLine.ele('cbc:ID', {}, String(index + 1));
      invoiceLine.ele(document.quantity, { unitCode: this.unitOf(line) }, String(line.quantity));
      invoiceLine.ele('cbc:LineExtensionAmount', { currencyID: currency }, amount(line.lineSubtotal ?? 0));
      const item = invoiceLine.ele('cac:Item');
      item.ele('cbc:Description', {}, line.description ?? '');
      // UNSPSC — the DIAN's `listID="001"`. From the product's own catalogue values, never guessed.
      const code = line.fiscalCodes?.['unspsc'];
      if (code) item.ele('cac:StandardItemIdentification').ele('cbc:ID', { schemeID: '999' }, code);
      invoiceLine
        .ele('cac:Price')
        .ele('cbc:PriceAmount', { currencyID: currency }, amount(line.price ?? 0));
    }

    return root.end({ pretty: false });
  }

  private party(
    node: xmlbuilder.XMLElement,
    name: string,
    taxId: string | null | undefined,
    accountType: '1' | '2',
    documentType: string,
    taxProfile: DianPartyTaxProfile,
  ): void {
    // `1` persona jurídica, `2` persona natural — the party's kind, not a constant.
    node.ele('cbc:AdditionalAccountID', {}, accountType);
    const party = node.ele('cac:Party');
    party.ele('cac:PartyName').ele('cbc:Name', {}, name);
    const legal = party.ele('cac:PartyTaxScheme');
    legal.ele('cbc:RegistrationName', {}, name);
    // Only the NIT (`31`) carries a verification digit that Colombia writes as its own attribute;
    // splitting the last digit off a cédula (`13`) or an alphanumeric passport removes a character
    // of the number itself. The document type is the one the party was recorded with, never assumed
    // to be a NIT. *Verificar con contabilidad/legal*: the DIAN's schemeID for a document without a
    // DV — a cédula, a passport — is sent here as `0` pending confirmation of the annex's value.
    const raw = (taxId ?? '').trim();
    const isNit = documentType === '31';
    legal.ele(
      'cbc:CompanyID',
      { schemeID: isNit ? this.checkDigit(taxId) : '0', schemeName: documentType },
      isNit ? raw.replace(/\D/g, '').slice(0, -1) || raw : raw,
    );
    // The responsibilities its RUT records, separated by `;` (FAJ26, FAK26), and the tax it is
    // responsible for (FAJ39–41, FAK39–41), as the party declared them (L-8b3e). Neither was ever
    // written: no responsibility at all, and `01 IVA` for every party.
    legal.ele('cbc:TaxLevelCode', {}, taxProfile.responsibilities.join(';'));
    legal.ele('cac:TaxScheme').ele('cbc:ID', {}, taxProfile.taxScheme.id).up().ele('cbc:Name', {}, taxProfile.taxScheme.name);
  }

  /**
   * The buyer's responsibilities and tax scheme, as it answered the market's buyer fields and the
   * document froze them, checked by the rule the numbering applied: a buyer that has not answered,
   * or answered what the market refuses, is refused here naming the field.
   */
  private buyerTaxProfile(buyer: DocumentBuyer): DianPartyTaxProfile {
    const standing = { kind: buyer.kind, taxId: buyer.identity?.taxId };
    const [problem] = buyerFiscalFieldProblems('CO', standing, buyer.fiscalProfile);
    const profile = problem ? null : partyTaxProfileOf(buyerFiscalFieldsFor('CO', buyer.kind), buyer.fiscalProfile);
    if (!profile) {
      throw new BadRequestError(problem && problem.reason !== 'required' ? 'invoices.buyer_fiscal_field_invalid' : 'invoices.buyer_fiscal_field_missing', {
        field: problem?.label ?? buyerFiscalFieldsFor('CO').map((field) => field.label).join(', '),
        authority: 'DIAN',
      });
    }
    return profile;
  }

  /**
   * `1` persona jurídica, `2` persona natural — the kind the document froze of its buyer.
   *
   * It used to be inferred: any classification but `INDIVIDUAL` was a company, a withholding agent
   * included, and a buyer with none was a company when the document was a NIT. Colombia issues
   * NITs to natural persons, and designates natural persons withholding agents. A buyer named by a
   * number always states its kind (`CK_invoices_customer_taxpayer_kind`, L-8b2).
   */
  private buyerAccountType(buyer: DocumentBuyer): '1' | '2' {
    if (buyer.kind === TaxpayerKind.COMPANY) return '1';
    if (buyer.kind === TaxpayerKind.INDIVIDUAL) return '2';
    throw new BadRequestError('einvoicing.buyer_kind_unknown', { buyer: buyer.name });
  }

  /**
   * `1` persona jurídica, `2` persona natural — the kind the issuing company states with its NIT.
   *
   * It was `1` for every issuer: a natural person registered as an obligado signed as a juridical
   * one. A company with an identifier always states its kind (`CK_organizations_taxpayer_kind`,
   * L-8b3a); one without an identifier cannot reach this builder.
   */
  private issuerAccountType(organization: Organization): '1' | '2' {
    if (organization.taxpayerKind === TaxpayerKind.COMPANY) return '1';
    if (organization.taxpayerKind === TaxpayerKind.INDIVIDUAL) return '2';
    throw new BadRequestError('einvoicing.issuer_kind_unknown', { issuer: organization.legalName });
  }

  /** The NIT's verification digit, which Colombia writes as its own attribute. */
  private checkDigit(taxId: string | null | undefined): string {
    const digits = (taxId ?? '').replace(/\D/g, '');
    return digits.slice(-1);
  }

  private assertIssuable(input: DianBuildInput): void {
    if (!input.organization.taxId?.trim()) throw new BadRequestError('einvoicing.co.organization_has_no_nit_electronic_invoice');
    if (!input.buyer.identity) {
      throw new BadRequestError('einvoicing.co.customer_customer_has_no_identification_document', {
        customer: input.buyer.name,
      });
    }
    if (!input.technicalKey?.trim()) throw new BadRequestError('einvoicing.co.invoicing_resolution_technical_key_missing_cufe');
    if (!input.resolution?.number?.trim()) {
      throw new BadRequestError('einvoicing.co.dian_invoicing_resolution_with_prefix_authorised');
    }
  }

  private headlineRate(invoice: Invoice): string {
    const rates = new Set(
      (invoice.lineItems ?? [])
        .filter((line) => Number(line.taxAmount ?? 0) > 0)
        .map((line) => Number(line.taxRate ?? 0) * 100),
    );
    const [first] = [...rates];
    return (first ?? 0).toFixed(2);
  }

  /** UN/ECE unit code. `94` unidad is the DIAN's default for an item with none stated. */
  private unitOf(line: { fiscalCodes?: Record<string, string> | null }): string {
    return line.fiscalCodes?.['unitCode'] ?? '94';
  }

  private date(value: Date | string): string {
    const iso = typeof value === 'string' ? value : value.toISOString();
    return iso.slice(0, 10);
  }

  /** `hh:mm:ss-05:00` — Colombia is UTC−5 all year, with no daylight saving. */
  private time(value: Date | string): string {
    const iso = typeof value === 'string' ? value : value.toISOString();
    const time = iso.length > 10 ? iso.slice(11, 19) : '12:00:00';
    return `${time}-05:00`;
  }
}

const UBL_INVOICE_NS = 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2';
const UBL_CREDIT_NOTE_NS = 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2';
const UBL_DEBIT_NOTE_NS = 'urn:oasis:names:specification:ubl:schema:xsd:DebitNote-2';

/**
 * Each DIAN document as UBL names it: the root, its namespace, the element that carries the type
 * code, and the line element with its quantity. One table rather than three branches, because
 * every one of them has to agree with the others or the document fails validation.
 */
const DOCUMENTS: Readonly<Record<string, { root: string; ns: string; typeCode: string; line: string; quantity: string }>> = {
  '01': { root: 'Invoice', ns: UBL_INVOICE_NS, typeCode: 'cbc:InvoiceTypeCode', line: 'cac:InvoiceLine', quantity: 'cbc:InvoicedQuantity' },
  '91': { root: 'CreditNote', ns: UBL_CREDIT_NOTE_NS, typeCode: 'cbc:CreditNoteTypeCode', line: 'cac:CreditNoteLine', quantity: 'cbc:CreditedQuantity' },
  '92': { root: 'DebitNote', ns: UBL_DEBIT_NOTE_NS, typeCode: 'cbc:DebitNoteTypeCode', line: 'cac:DebitNoteLine', quantity: 'cbc:DebitedQuantity' },
};
const CAC_NS = 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2';
const CBC_NS = 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2';
const EXT_NS = 'urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2';
const STS_NS = 'dian:gov:co:facturaelectronica:Structures-2-1';
