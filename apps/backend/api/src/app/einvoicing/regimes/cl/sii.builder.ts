import * as xmlbuilder from 'xmlbuilder';
import { Invoice } from '../../../invoices/entities/invoice.entity';
import { Organization } from '../../../organizations/entities/organization.entity';
import { requireBuyerDocument } from '../buyer-document';
import type { DocumentBuyer } from '../document-buyer';
import { roundToCurrency } from '../../../common/money';
import { BadRequestError } from '../../../i18n/localized.exception';
import { buyerFiscalFieldProblems } from '../../../markets';
import { issuedDocumentType } from '../fiscal-number';
import { ModifiedDocumentReference, requiredNumber, requiredReasonCode } from '../modified-document';

/**
 * Chile — Documento Tributario Electrónico, SII.
 *
 * ## The CAF, and why it is not like an NCF
 *
 * The SII issues a *Código de Autorización de Folios*: an XML containing a range of document
 * numbers **and an RSA private key** that authorises them. A DTE carries a `TED` — timbre
 * electrónico — sealed with that key, and the SII verifies the timbre against the public key it
 * issued with the range. So a Chilean document is signed twice, with two different keys: the
 * taxpayer's certificate signs the DTE, and the CAF's key signs the timbre inside it.
 *
 * That is why the folio range cannot be a counter like the Dominican NCF. Exhausting a CAF means
 * requesting another one from the SII, and the new range comes with its own key: a document
 * numbered from range A and sealed with range B's key is rejected.
 *
 * ## Amounts are integers
 *
 * The Chilean peso has no minor unit, and the SII rejects a decimal point in a peso amount. The
 * rounding already happens in `roundToCurrency`, which knows CLP has zero decimals; what this adds
 * is writing them without a decimal separator, which is a formatting rule and not an arithmetic one.
 *
 * *Verificar con contabilidad/legal*: the `TED`'s own field order (`DD`, and the `FRMT` sealed over
 * it) is fixed by the SII's technical instructions, and the document types (`33` factura afecta,
 * `34` exenta, `61` nota de crédito) come from its own list.
 */
export interface SiiBuildInput {
  invoice: Invoice;
  organization: Organization;
  /** The buyer as the document froze them (L-8b2). */
  buyer: DocumentBuyer;
  /** Set on a nota de crédito/débito: the DTE it refers to, and the SII's `CodRef` for why. */
  modifies?: ModifiedDocumentReference | null;
  /** The authorised range this folio was drawn from, and the key that seals its timbre. */
  caf: { folio: number; rangeFrom: number; rangeTo: number; authorizedOn: string; privateKeyPem: string; rawCafXml: string };
  /** What the company declared to the SII (`organizations.fiscal_profile`). */
  issuer: SiiIssuer;
  /** Where the document is issued from. */
  origin: SiiOrigin;
}

/** `GiroEmis` and `Acteco`: the company's giro and economic activity code, as it registered them. */
export interface SiiIssuer {
  giro: string;
  activityCode: string;
}

/** `DirOrigen`, `CmnaOrigen` and the optional `CiudadOrigen`: the company's address and comuna. */
export interface SiiOrigin {
  address: string;
  comuna: string;
  city: string | null;
}

export class SiiBuilder {
  build(input: SiiBuildInput): { xml: string; ted: string; folio: number } {
    this.assertIssuable(input);
    const documentId = `DTE-${this.documentType(input.invoice)}-${input.caf.folio}`;
    const ted = this.ted(input);
    return { xml: this.dte(input, documentId, ted), ted, folio: input.caf.folio };
  }

  /**
   * The `DD` — the data the timbre seals.
   *
   * The SII fixes it: issuer RUT, document type, folio, date, receiver RUT, receiver name, total,
   * the first line's description, the CAF, and the moment of stamping. Its purpose is that a
   * printed document can be verified offline from its own barcode, so it deliberately carries the
   * few fields a person would check by eye.
   */
  ted(input: SiiBuildInput): string {
    const { invoice, organization, buyer, caf } = input;

    const dd = xmlbuilder
      .create('DD')
      .ele('RE', {}, this.rut(organization.taxId))
      .up()
      .ele('TD', {}, this.documentType(invoice))
      .up()
      .ele('F', {}, String(caf.folio))
      .up()
      .ele('FE', {}, this.date(invoice.issueDate))
      .up()
      .ele('RR', {}, this.rut(this.buyerRut(buyer)))
      .up()
      .ele('RSR', {}, buyer.name.slice(0, 40))
      .up()
      .ele('MNT', {}, this.integer(invoice.total))
      .up()
      .ele('IT1', {}, (invoice.lineItems?.[0]?.description ?? '').slice(0, 40))
      .up();

    return dd.end({ pretty: false });
  }

  private dte(input: SiiBuildInput, documentId: string, ted: string): string {
    const { invoice, organization, buyer } = input;

    const root = xmlbuilder
      .create('DTE', { encoding: 'ISO-8859-1' })
      .att('xmlns', SII_NS)
      .att('version', '1.0');

    // The signature references this element by id, not the envelope: signing the envelope is a
    // document the SII rejects.
    const documento = root.ele('Documento').att('ID', documentId);

    const encabezado = documento.ele('Encabezado');
    const idDoc = encabezado.ele('IdDoc');
    idDoc.ele('TipoDTE', {}, this.documentType(invoice));
    idDoc.ele('Folio', {}, String(input.caf.folio));
    idDoc.ele('FchEmis', {}, this.date(invoice.issueDate));

    const emisor = encabezado.ele('Emisor');
    emisor.ele('RUTEmisor', {}, this.rut(organization.taxId));
    emisor.ele('RznSoc', {}, organization.legalName);
    emisor.ele('GiroEmis', {}, input.issuer.giro);
    emisor.ele('Acteco', {}, input.issuer.activityCode);
    emisor.ele('DirOrigen', {}, input.origin.address);
    emisor.ele('CmnaOrigen', {}, input.origin.comuna);
    if (input.origin.city) emisor.ele('CiudadOrigen', {}, input.origin.city);

    // The receptor in the schema's order: RUT, name, giro, then the address — its street and its
    // comuna, the locality of a Chilean address. The numbering stopped a factura whose buyer lacks
    // either, or states one longer than the schema takes (`markets/cl/documents.ts`), before a
    // folio was drawn for it; a note may carry them, and does when the buyer has them.
    const receptor = encabezado.ele('Receptor');
    receptor.ele('RUTRecep', {}, this.rut(this.buyerRut(buyer)));
    receptor.ele('RznSocRecep', {}, buyer.name);
    receptor.ele('GiroRecep', {}, this.buyerGiro(buyer));
    if (buyer.address) receptor.ele('DirRecep', {}, buyer.address);
    if (buyer.city) receptor.ele('CmnaRecep', {}, buyer.city);

    const totales = encabezado.ele('Totales');
    totales.ele('MntNeto', {}, this.integer(invoice.taxedTotal ?? invoice.subtotal));
    if (roundToCurrency(invoice.exemptTotal ?? 0, 'CLP') > 0) {
      totales.ele('MntExe', {}, this.integer(invoice.exemptTotal ?? 0));
    }
    totales.ele('TasaIVA', {}, this.headlineRate(invoice));
    totales.ele('IVA', {}, this.integer(invoice.tax ?? 0));
    totales.ele('MntTotal', {}, this.integer(invoice.total));

    for (const [index, line] of (invoice.lineItems ?? []).entries()) {
      const detalle = documento.ele('Detalle');
      detalle.ele('NroLinDet', {}, String(index + 1));
      const code = line.fiscalCodes?.['codigoItem'];
      if (code) {
        const identifier = detalle.ele('CdgItem');
        identifier.ele('TpoCodigo', {}, 'INT1');
        identifier.ele('VlrCodigo', {}, code);
      }
      detalle.ele('NmbItem', {}, (line.description ?? '').slice(0, 80));
      detalle.ele('QtyItem', {}, String(line.quantity));
      detalle.ele('PrcItem', {}, this.integer(line.price ?? 0));
      detalle.ele('MontoItem', {}, this.integer(line.lineSubtotal ?? 0));
    }

    // ── A note refers to the DTE it corrects ────────────────────────────────────────────
    //
    // The SII's `Referencia`: which document (`TpoDocRef`, `FolioRef`, `FchRef`) and what the note
    // does to it (`CodRef`: 1 annuls it, 2 corrects its text, 3 corrects its amounts). A nota de
    // crédito without it is rejected, and the builder wrote none (FAC-INV-05 / MP-10). The schema
    // puts `Referencia` after `Detalle` and before the timbre, which is where it is written.
    if (input.modifies) {
      const modifiedNumber = requiredNumber(input.modifies);
      const referencia = documento.ele('Referencia');
      referencia.ele('NroLinRef', {}, '1');
      referencia.ele('TpoDocRef', {}, input.modifies.documentType ?? '');
      // The SII refers to a DTE by its folio — the consecutive the authority granted — not by a
      // formatted number.
      // The folio the SII granted, as it was recorded at issuance; the formatted number is the
      // fallback for a document numbered before the sequence was kept beside it.
      referencia.ele(
        'FolioRef',
        {},
        String(input.modifies.sequence ?? (modifiedNumber.replace(/\D/g, '') || modifiedNumber)),
      );
      referencia.ele('FchRef', {}, input.modifies.issueDate);
      referencia.ele('CodRef', {}, requiredReasonCode(input.modifies, invoice.adjustmentReason ?? 'OTHER'));
      if (input.modifies.reasonText) referencia.ele('RazonRef', {}, input.modifies.reasonText.slice(0, 90));
    }

    // The timbre, whose `FRMT` is sealed with the CAF's own key rather than the taxpayer's
    // certificate. Written unsealed here; `SiiRegimeAdapter.seal` fills it.
    const tedNode = documento.ele('TED').att('version', '1.0');
    tedNode.raw(ted.replace(/<\?xml[^>]*\?>/, ''));
    tedNode.ele('FRMT', { algoritmo: 'SHA1withRSA' }, '');

    documento.ele('TmstFirma', {}, this.timestamp(invoice.issueDate));

    return root.end({ pretty: false });
  }

  /**
   * `33` factura afecta, `34` exenta, `56` nota de débito, `61` nota de crédito.
   *
   * The authority's type the document was numbered as — recorded at issuance by the market's own
   * rule (`markets/<cc>/documents.ts`), never decided again here: two copies of the rule is how a
   * document ends up numbered from one range and built as another type.
   */
  documentType(invoice: Invoice): string {
    return issuedDocumentType(invoice, ['33', '34', '56', '61']);
  }

  /**
   * `GiroRecep`: the buyer's line of business, as it answered the market's buyer field and the
   * document froze it (L-8b3c). A buyer without one is refused by the rule the numbering applied,
   * naming the field — a document is never sent with a giro supplied for its buyer.
   */
  private buyerGiro(buyer: DocumentBuyer): string {
    const [problem] = buyerFiscalFieldProblems('CL', { kind: buyer.kind, taxId: buyer.identity?.taxId }, buyer.fiscalProfile);
    if (problem) {
      throw new BadRequestError(problem.reason === 'required' ? 'invoices.buyer_fiscal_field_missing' : 'invoices.buyer_fiscal_field_invalid', {
        field: problem.label,
        authority: 'SII',
      });
    }
    return buyer.fiscalProfile['giro'];
  }

  /**
   * The buyer's RUT, which is the only document the SII names a receptor by: a buyer the document
   * names by another (a passport) is refused by name rather than written into the RUT's place, as
   * it was when any number the customer held went in as one (L-8b2).
   */
  private buyerRut(buyer: DocumentBuyer): string | null {
    return requireBuyerDocument('sii', buyer, { code: 'RUT', country: 'CL' });
  }

  /** `12345678-9` — the SII writes the RUT with its check character and no thousands dots. */
  private rut(value: string | null | undefined): string {
    const raw = (value ?? '').replace(/[.\s]/g, '').toUpperCase();
    if (raw.includes('-')) return raw;
    return raw.length > 1 ? `${raw.slice(0, -1)}-${raw.slice(-1)}` : raw;
  }

  /** The peso has no minor unit, and the SII rejects a decimal point in an amount. */
  private integer(value: number): string {
    return String(Math.round(roundToCurrency(value, 'CLP')));
  }

  private headlineRate(invoice: Invoice): string {
    const rates = (invoice.lineItems ?? [])
      .filter((line) => Number(line.taxAmount ?? 0) > 0)
      .map((line) => Number(line.taxRate ?? 0) * 100);
    return (rates[0] ?? 19).toFixed(1);
  }

  private assertIssuable(input: SiiBuildInput): void {
    if (!this.rut(input.organization.taxId)) throw new BadRequestError('einvoicing.cl.organization_has_no_rut_sii_does');
    if (!this.buyerRut(input.buyer)) {
      throw new BadRequestError('einvoicing.cl.customer_customer_has_no_rut', {
        customer: input.buyer.name,
      });
    }
    if (!input.caf?.privateKeyPem) throw new BadRequestError('einvoicing.cl.sii_caf_missing_without_key_document');
    // A folio outside the authorised range is rejected: the SII verifies the timbre against the
    // key it issued *with that range*, so the two are one fact and not two.
    if (input.caf.folio < input.caf.rangeFrom || input.caf.folio > input.caf.rangeTo) {
      throw new BadRequestError('einvoicing.cl.folio_folio_outside_authorised_range_from', {
        folio: input.caf.folio,
        from: input.caf.rangeFrom,
        to: input.caf.rangeTo,
      });
    }
  }

  private date(value: Date | string): string {
    const iso = typeof value === 'string' ? value : value.toISOString();
    return iso.slice(0, 10);
  }

  private timestamp(value: Date | string): string {
    const iso = typeof value === 'string' ? value : value.toISOString();
    return iso.length > 10 ? iso.slice(0, 19) : `${iso}T12:00:00`;
  }
}

const SII_NS = 'http://www.sii.cl/SiiDte';
