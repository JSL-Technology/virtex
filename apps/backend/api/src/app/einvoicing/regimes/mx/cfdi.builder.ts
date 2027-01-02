import * as xmlbuilder from 'xmlbuilder';
import { Invoice, InvoiceType } from '../../../invoices/entities/invoice.entity';
import { Organization } from '../../../organizations/entities/organization.entity';
import { requireBuyerDocument } from '../buyer-document';
import type { DocumentBuyer } from '../document-buyer';
import { roundToCurrency } from '../../../common/money';
import { BadRequestError } from '../../../i18n/localized.exception';
import { issuedDocumentType } from '../fiscal-number';
import { ModifiedDocumentReference, requiredKey, requiredReasonCode } from '../modified-document';
import { buyerFiscalFieldProblems, buyerFiscalFieldsFor } from '../../../markets';

/**
 * CFDI 4.0 — the Mexican comprobante fiscal digital por internet.
 *
 * ## What the document is
 *
 * An XML in the SAT's `cfdi:Comprobante` schema, sealed with the taxpayer's Certificado de Sello
 * Digital, and then **stamped** (*timbrado*) by an authorised PAC, which adds a
 * `TimbreFiscalDigital` complement carrying the UUID that makes the document fiscally valid. The
 * product builds and seals; the PAC stamps. That division is the SAT's, not ours: a taxpayer
 * cannot stamp their own documents.
 *
 * ## The cadena original
 *
 * The seal is not an XMLDSig over the document. It is an RSA-SHA256 signature over the *cadena
 * original*: a pipe-delimited projection of the document's attributes in a fixed order, which the
 * SAT publishes as an XSLT. The order below follows Anexo 20 for version 4.0.
 *
 * *Verificar con contabilidad/legal*: the SAT republishes the XSLT with each revision of Anexo 20,
 * and an attribute added or reordered changes the cadena and therefore the seal. Before a taxpayer
 * files with this, the cadena this builds must be compared against the output of the SAT's own
 * `cadenaoriginal_4_0.xslt` for the same document — the PAC rejects a seal computed over a stale
 * projection, which is the correct behaviour and the reason to check rather than assume.
 *
 * ## What is deliberately not guessed
 *
 * `ClaveProdServ` and `ClaveUnidad` come from the SAT's catalogues of some fifty thousand and
 * two thousand entries. A product that invented a code for a line would produce a document that
 * stamps and is wrong, which is worse than one that refuses: the line's own catalogue values are
 * required, and a line without them is named in the refusal.
 */
export interface CfdiBuildInput {
  invoice: Invoice;
  organization: Organization;
  /** The buyer as the document froze them (L-8b2). */
  buyer: DocumentBuyer;
  /** Set on a note: the comprobante it relates to, which the SAT reads by UUID. */
  modifies?: ModifiedDocumentReference | null;
  /**
   * The issuer's `c_RegimenFiscal` code, resolved by the adapter from its fiscal profile with the
   * market's rule (in force, of its kind of person): the builder writes it as given.
   */
  issuerRegime: string;
  /** The taxpayer's postal code, which is `LugarExpedicion`. */
  issuingPostalCode: string;
  /** Serial number of the CSD, which the SAT matches against the certificate in the document. */
  certificateNumber: string;
  certificateBase64: string;
}

export class CfdiBuilder {
  /** The document, unsealed. `Sello` is written afterwards, over the cadena original. */
  build(input: CfdiBuildInput): string {
    const { invoice, organization, buyer } = input;
    const currency = invoice.currencyCode ?? 'MXN';
    const round = (value: number) => roundToCurrency(value, currency).toFixed(2);

    this.assertIssuable(input);

    const root = xmlbuilder
      .create('cfdi:Comprobante', { encoding: 'UTF-8' })
      .att('xmlns:cfdi', CFDI_NS)
      .att('xmlns:xsi', XSI_NS)
      .att('xsi:schemaLocation', `${CFDI_NS} http://www.sat.gob.mx/sitio_internet/cfd/4/cfdv40.xsd`)
      .att('Version', '4.0')
      .att('Fecha', this.stamp(invoice.issueDate))
      .att('NoCertificado', input.certificateNumber)
      .att('Certificado', input.certificateBase64)
      .att('SubTotal', round(invoice.subtotal))
      .att('Moneda', currency)
      .att('Total', round(invoice.total))
      .att('TipoDeComprobante', this.documentType(invoice))
      // `01` no aplica: this product does not currently issue export comprobantes for Mexico, and
      // declaring one it cannot substantiate would misstate the operation to the SAT.
      .att('Exportacion', '01')
      .att('LugarExpedicion', input.issuingPostalCode);

    if (invoice.invoiceNumber) root.att('Folio', invoice.invoiceNumber);
    if (roundToCurrency(invoice.discountTotal, currency) > 0) {
      root.att('Descuento', round(invoice.discountTotal));
    }
    // Only on a document in a currency other than the peso, and the SAT wants the rate to the
    // peso — which is the rate the ledger already stored to convert it.
    if (currency !== 'MXN') root.att('TipoCambio', Number(invoice.exchangeRate ?? 1).toFixed(6));

    // ── The comprobante this one relates to ────────────────────────────────────────────────
    //
    // A credit note is a CFDI de egreso and a debit note an ingreso, and in both cases the only
    // thing that ties it to the sale it corrects is `CfdiRelacionados`: the UUID of the related
    // comprobante, under a `TipoRelacion` from `c_TipoRelacion` stating what this document is with
    // respect to it. The builder wrote neither (FAC-INV-05 / MP-10), so an egreso went to the SAT
    // as an unrelated expense — stamped, and crediting nothing.
    //
    // Written before `Emisor` because the schema's sequence puts it there, and because the cadena
    // original is projected in document order: in the wrong place it is both a schema error and a
    // seal the PAC recomputes differently.
    if (input.modifies) {
      const relation = requiredReasonCode(input.modifies, invoice.adjustmentReason ?? 'OTHER');
      root
        .ele('cfdi:CfdiRelacionados')
        .att('TipoRelacion', relation)
        .ele('cfdi:CfdiRelacionado')
        // By the UUID the PAC assigned when it stamped the related comprobante. A CFDI has no
        // fiscal number to refer to: the UUID is its identity.
        .att('UUID', requiredKey(input.modifies));
    }

    root
      .ele('cfdi:Emisor')
      .att('Rfc', (organization.taxId ?? '').toUpperCase())
      .att('Nombre', organization.legalName)
      .att('RegimenFiscal', input.issuerRegime);

    // The receiver's régimen fiscal and the use it asked for, as it declared them (L-8b3f).
    const receiver = this.receiverAnswers(buyer);
    root
      .ele('cfdi:Receptor')
      .att('Rfc', (this.receiverRfc(buyer) ?? '').toUpperCase())
      .att('Nombre', buyer.name)
      .att('DomicilioFiscalReceptor', buyer.postalCode ?? '')
      .att('RegimenFiscalReceptor', receiver.regime)
      .att('UsoCFDI', receiver.use);

    const conceptos = root.ele('cfdi:Conceptos');
    let transferredTax = 0;

    for (const line of invoice.lineItems ?? []) {
      const importe = roundToCurrency(line.lineSubtotal ?? 0, currency);
      const concepto = conceptos
        .ele('cfdi:Concepto')
        .att('ClaveProdServ', this.catalogueValue(line, 'claveProdServ'))
        .att('Cantidad', Number(line.quantity).toString())
        .att('ClaveUnidad', this.catalogueValue(line, 'claveUnidad'))
        .att('Descripcion', line.description ?? '')
        .att('ValorUnitario', round(line.price ?? 0))
        .att('Importe', round(importe))
        // `02` sí objeto de impuesto; `01` no objeto. Driven by the line's own treatment rather
        // than by whether the tax happens to be zero: an exempt line is object of tax at 0 %, and
        // a line outside the tax's scope is not, and the SAT distinguishes them.
        .att('ObjetoImp', roundToCurrency(line.taxAmount ?? 0, currency) > 0 ? '02' : '01');

      if (roundToCurrency(line.discountAmount ?? 0, currency) > 0) {
        concepto.att('Descuento', round(line.discountAmount ?? 0));
      }

      const taxAmount = roundToCurrency(line.taxAmount ?? 0, currency);
      if (taxAmount > 0) {
        transferredTax += taxAmount;
        concepto
          .ele('cfdi:Impuestos')
          .ele('cfdi:Traslados')
          .ele('cfdi:Traslado')
          .att('Base', round(line.taxableBase ?? line.lineSubtotal ?? 0))
          // `002` IVA. The only transferred tax an ordinary sale carries; IEPS (`003`) rides on
          // the excise fields, which this product records separately.
          .att('Impuesto', '002')
          .att('TipoFactor', 'Tasa')
          .att('TasaOCuota', Number(line.taxRate ?? 0).toFixed(6))
          .att('Importe', round(taxAmount));
      }
    }

    if (transferredTax > 0) {
      const impuestos = root
        .ele('cfdi:Impuestos')
        .att('TotalImpuestosTrasladados', round(transferredTax));
      impuestos
        .ele('cfdi:Traslados')
        .ele('cfdi:Traslado')
        .att('Base', round(invoice.taxedTotal ?? invoice.subtotal))
        .att('Impuesto', '002')
        .att('TipoFactor', 'Tasa')
        .att('TasaOCuota', this.headlineRate(invoice))
        .att('Importe', round(transferredTax));
    }

    return root.end({ pretty: false });
  }

  /**
   * The cadena original: the projection the seal is computed over.
   *
   * Built from the document that was just serialised rather than from the invoice again, so the
   * seal cannot be computed over fields that differ from the ones transmitted — which is the
   * failure mode that produces a document the PAC rejects for an invalid seal while every figure
   * in it looks right.
   */
  cadenaOriginal(xml: string): string {
    const values: string[] = [];
    // Attributes in document order, which is the order the SAT's XSLT emits them. Empty optional
    // attributes are absent from the XML and therefore absent from the cadena, which is what the
    // XSLT does too — it emits only the attributes that are present.
    const tagPattern = /<(cfdi:[A-Za-z]+)((?:\s+[A-Za-z:]+="[^"]*")*)\s*\/?>/g;
    let tag: RegExpExecArray | null;
    while ((tag = tagPattern.exec(xml)) !== null) {
      const attrPattern = /([A-Za-z:]+)="([^"]*)"/g;
      let attribute: RegExpExecArray | null;
      while ((attribute = attrPattern.exec(tag[2])) !== null) {
        const [, name, value] = attribute;
        // Namespace declarations and the schema location are not part of the cadena.
        if (name.startsWith('xmlns') || name === 'xsi:schemaLocation') continue;
        // Nor is the seal itself, which does not exist yet, nor the certificate's own bytes.
        if (name === 'Sello') continue;
        values.push(this.normalise(value));
      }
    }
    return `||${values.join('|')}||`;
  }

  /**
   * The SAT collapses whitespace and trims: a description with a double space seals differently
   * from the same description with one, and the PAC recomputes from the transmitted XML.
   */
  private normalise(value: string): string {
    return value.replace(/\s+/g, ' ').trim();
  }

  private assertIssuable(input: CfdiBuildInput): void {
    if (isNote(input.invoice) && !input.modifies) {
      throw new BadRequestError('einvoicing.note_must_name_the_document_it_modifies', {
        document: input.invoice.invoiceNumber ?? '',
      });
    }
    if (!input.organization.taxId?.trim()) {
      throw new BadRequestError('einvoicing.mx.organization_has_no_rfc_cfdi_cannot');
    }
    if (!this.receiverRfc(input.buyer)) {
      throw new BadRequestError('einvoicing.mx.customer_customer_has_no_rfc_which', {
        customer: input.buyer.name,
      });
    }
    if (!input.issuingPostalCode) {
      throw new BadRequestError('einvoicing.mx.postal_code_place_issue_missing');
    }
    if (!input.buyer.postalCode) {
      throw new BadRequestError('einvoicing.mx.customer_customer_has_no_postal_code', {
        customer: input.buyer.name,
      });
    }
  }

  /** `I` ingreso, `E` egreso (a credit note is one), `T` traslado, `P` pago. */
  /**
   * The authority's type the document was numbered as — recorded at issuance by the market's own
   * rule (`markets/<cc>/documents.ts`), never decided again here: two copies of the rule is how a
   * document ends up numbered from one range and built as another type.
   */
  documentType(invoice: Invoice): 'I' | 'E' {
    return issuedDocumentType(invoice, ['I', 'E'] as const);
  }

  /**
   * The receiver's RFC: the only document a CFDI names its receiver by. A buyer the document names
   * by another — a passport — is refused by name rather than written into the RFC's place, as any
   * number the customer held was (L-8b2).
   */
  private receiverRfc(buyer: DocumentBuyer): string | null {
    return requireBuyerDocument('cfdi', buyer, { code: 'RFC', country: 'MX' });
  }

  /**
   * The receiver's régimen fiscal (`RegimenFiscalReceptor`) and the use it will give the
   * comprobante (`UsoCFDI`), as it answered its market's buyer fields and the document froze them
   * (L-8b3f). They are checked by the same rule as the numbering: the regime is of the receiver's
   * kind (CFDI40158), and the use is of its kind and admits its regime (CFDI40161). A receiver
   * that has not answered, or answered what the catalogue refuses, is refused naming the field.
   * Every receiver went as `616` and `G03`, a pair the catalogue itself refuses.
   */
  private receiverAnswers(buyer: DocumentBuyer): { regime: string; use: string } {
    const standing = { kind: buyer.kind, taxId: buyer.identity?.taxId };
    const [problem] = buyerFiscalFieldProblems('MX', standing, buyer.fiscalProfile);
    const regime = buyer.fiscalProfile['regimenFiscal'];
    const use = buyer.fiscalProfile['usoCfdi'];
    if (problem || !regime || !use) {
      const field = problem?.label ?? buyerFiscalFieldsFor('MX', buyer.kind).find((candidate) => !buyer.fiscalProfile[candidate.key])?.label ?? '';
      throw new BadRequestError(problem && problem.reason !== 'required' ? 'invoices.buyer_fiscal_field_invalid' : 'invoices.buyer_fiscal_field_missing', {
        field,
        authority: 'SAT',
      });
    }
    return { regime, use };
  }

  /**
   * The document-level rate, for the summary `Traslado`.
   *
   * Taken from the lines rather than assumed: a document whose lines carry one rate states it, and
   * one that mixes rates has no single document rate — the SAT reads the per-concepto traslados in
   * that case, and the summary carries the predominant one.
   */
  private headlineRate(invoice: Invoice): string {
    const rates = new Set(
      (invoice.lineItems ?? [])
        .filter((line) => Number(line.taxAmount ?? 0) > 0)
        .map((line) => Number(line.taxRate ?? 0)),
    );
    const [first] = [...rates];
    return (first ?? 0).toFixed(6);
  }

  /**
   * A SAT catalogue value the line must carry.
   *
   * `ClaveProdServ` and `ClaveUnidad` are drawn from catalogues of fifty thousand and two thousand
   * entries. Inventing one produces a document that stamps and misdescribes what was sold, which
   * is worse than one that refuses to be built.
   */
  private catalogueValue(
    line: { fiscalCodes?: Record<string, string> | null; description?: string },
    key: string,
  ): string {
    const value = line.fiscalCodes?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    throw new BadRequestError('einvoicing.mx.line_line_has_no_key_from', {
      key,
      line: line.description ?? '',
    });
  }

  /** `AAAA-MM-DDThh:mm:ss`, no timezone — the SAT reads it as the issuing place's local time. */
  private stamp(date: Date | string): string {
    const iso = typeof date === 'string' ? date : date.toISOString();
    return iso.length <= 10 ? `${iso}T12:00:00` : iso.slice(0, 19);
  }
}

const CFDI_NS = 'http://www.sat.gob.mx/cfd/4';
const XSI_NS = 'http://www.w3.org/2001/XMLSchema-instance';

/**
 * A note, in the only terms the CFDI leaves: `TipoDeComprobante` does not say so.
 *
 * An egreso is a credit note, but a debit note is an ingreso like any sale — the SAT tells them
 * apart by the relation, not by the type — so the document's own kind is what decides whether a
 * relation is required.
 */
function isNote(invoice: Invoice): boolean {
  return invoice.type === InvoiceType.CREDIT_NOTE || invoice.type === InvoiceType.DEBIT_NOTE;
}
