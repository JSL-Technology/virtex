import * as xmlbuilder from 'xmlbuilder';
import { Invoice } from '../../../invoices/entities/invoice.entity';
import { InvoiceLineItem } from '../../../invoices/entities/invoice-line-item.entity';
import { Organization } from '../../../organizations/entities/organization.entity';
import { TaxTreatment } from '../../../contracts/tax-calculation/tax-calculation.contract';
import { requireBuyerDocument } from '../buyer-document';
import type { DocumentBuyer } from '../document-buyer';
import { multiplyAmount, roundToCurrency } from '../../../common/money';
import { BadRequestError } from '../../../i18n/localized.exception';
import { buyerFiscalFieldProblems } from '../../../markets';
import { issuedDocumentType } from '../fiscal-number';
import { ModifiedDocumentReference, requiredReasonCode, requiredSequence } from '../modified-document';
import type { AuthorisedFolios } from './authorised-folios';
import { siiRut } from './sii-rut';
import { base64Lines } from '../base64-lines';

/**
 * Chile — Documento Tributario Electrónico, SII (Formato DTE v2.5; Instructivo Emisión DTE).
 *
 * ## Signed twice, with two keys
 *
 * The SII issues each range of folios with an authorisation (`AUTORIZACION`) holding the CAF — the
 * data it authorised and its own signature — and an RSA key generated for that range. Every DTE
 * carries a timbre (`TED`): its data (`DD`, the CAF inside it) sealed with that key (`FRMT`). The
 * taxpayer's certificate then signs the document (`Documento`), timbre included. This builds the
 * `DD` first (`timbreData`), the adapter seals it with the range's key, and the document is built
 * around the timbre exactly as it was sealed (`build`) — the string signed is the string written.
 *
 * ## ISO-8859-1, and nothing outside it
 *
 * The SII reads DTEs in ISO-8859-1 and verifies the timbre over those bytes. A character the set
 * does not have — `€`, an emoji, a typographic quote — is refused by name and field, never replaced:
 * the SII rejects the file («Invalid Character») or finds a timbre that does not verify.
 *
 * ## Amounts are whole pesos
 *
 * The peso has no minor unit. Every amount of the books is already rounded to it (`roundToCurrency`
 * for CLP), so an amount with cents here is a defect before this, refused rather than rounded into
 * a document that disagrees with the ledger. A document in another currency needs the SII's
 * `OtraMoneda` section, which this regime does not write: it is refused, not declared in pesos.
 *
 * The document types are the SII's: `33` factura afecta, `34` exenta, `56` nota de débito and `61`
 * nota de crédito.
 */
export interface SiiBuildInput {
  invoice: Invoice;
  organization: Organization;
  /** The buyer as the document froze them (L-8b2). */
  buyer: DocumentBuyer;
  /** Set on a nota de crédito/débito: the DTE it refers to, and the SII's `CodRef` for why. */
  modifies?: ModifiedDocumentReference | null;
  /** The folio drawn for the document. */
  folio: number;
  /** The authorisation the folio was drawn from — its CAF, never its key (`readAuthorisedFolios`). */
  authorisation: Omit<AuthorisedFolios, 'privateKeyPem'>;
  /** What the company declared to the SII (`organizations.fiscal_profile`). */
  issuer: SiiIssuer;
  /** Where the document is issued from. */
  origin: SiiOrigin;
  /**
   * When the timbre and the document are signed, on the company's clock, `YYYY-MM-DDTHH:MM:SS`:
   * the timbre's `TSTED` and the document's `TmstFirma`. One reading of the clock for both.
   */
  signedAt: string;
}

/** The timbre as the range's key sealed it: its data exactly as signed, and the signature. */
export interface SealedTimbre {
  dd: string;
  frmt: string;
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

/** The longest text each element takes (Formato DTE v2.5; DTE_v10.xsd). */
const MAX = {
  RznSoc: 100,
  GiroEmis: 80,
  RznSocRecep: 100,
  GiroRecep: 40,
  NmbItem: 80,
  DscItem: 1000,
  VlrCodigo: 35,
  RazonRef: 90,
  // The timbre's two glosses: «con un máximo de 40 caracteres» (Instructivo, A.2.3 g and i).
  RSR: 40,
  IT1: 40,
} as const;

export class SiiBuilder {
  /**
   * The `DD` — the data the timbre seals, in the order the Instructivo fixes (A.2.3): issuer RUT,
   * document type, folio, date, receiver RUT, receiver name, total, the first item, the CAF, and the
   * moment of stamping. It is what a printed document is verified by offline, from its PDF417.
   *
   * Written by hand rather than through a serialiser: these characters are what is signed. The
   * text of `RSR` and `IT1` carries the five entities XML predefines, as the Instructivo asks
   * (A.2.4), and there is no whitespace between tags, which is what its digest is computed over.
   */
  timbreData(input: SiiBuildInput): string {
    this.assertIssuable(input);
    const { invoice, organization, buyer, folio, authorisation, signedAt } = input;
    const [first] = this.lines(invoice);
    const leaf = (name: string, value: string) => `<${name}>${timbreText(value)}</${name}>`;
    return [
      '<DD>',
      leaf('RE', this.issuerRut(organization)),
      leaf('TD', this.documentType(invoice)),
      leaf('F', String(folio)),
      leaf('FE', this.date(invoice.issueDate)),
      leaf('RR', this.buyerRut(buyer)),
      leaf('RSR', firstCharacters(latin1('RznSocRecep', buyer.name.trim()), MAX.RSR)),
      leaf('MNT', this.pesos('MntTotal', invoice.total)),
      leaf('IT1', firstCharacters(latin1('NmbItem', first.description.trim()), MAX.IT1)),
      authorisation.caf,
      leaf('TSTED', signedAt),
      '</DD>',
    ].join('');
  }

  /** The DTE, around the timbre exactly as it was sealed. */
  build(input: SiiBuildInput, timbre: SealedTimbre): string {
    this.assertIssuable(input);
    const { invoice, organization, buyer } = input;
    const documentType = this.documentType(invoice);

    // `xmlns:xsi` on the DTE itself, not only on the envío that will carry it (F-48). The SII's
    // canonicalisation is inclusive C14N (`xmldsignature_v10.xsd` fixes it), which writes every
    // namespace in scope of `Documento` — and the `EnvioDTE` declares `xsi` on its second line, as
    // the SII requires (Instructivo, A.3.1). A DTE signed without it in scope computes a digest the
    // envío no longer has: xmlsec1 and xml-crypto both refuse it there. Declared here, `Documento`
    // has the same namespaces alone and in any envío, and the signature verifies in both.
    const root = xmlbuilder
      .create('DTE', { encoding: 'ISO-8859-1' })
      .att('xmlns', SII_NS)
      .att('xmlns:xsi', XSI_NS)
      .att('version', '1.0');

    // The signature references this element by id, not the envelope: signing the envelope is a
    // document the SII rejects.
    const documento = root.ele('Documento').att('ID', siiDocumentId(siiDocumentKey(documentType, input.folio)));

    const encabezado = documento.ele('Encabezado');
    const idDoc = encabezado.ele('IdDoc');
    idDoc.ele('TipoDTE', {}, documentType);
    idDoc.ele('Folio', {}, String(input.folio));
    idDoc.ele('FchEmis', {}, this.date(invoice.issueDate));

    const emisor = encabezado.ele('Emisor');
    emisor.ele('RUTEmisor', {}, this.issuerRut(organization));
    emisor.ele('RznSoc', {}, bounded('RznSoc', organization.legalName, MAX.RznSoc));
    emisor.ele('GiroEmis', {}, bounded('GiroEmis', input.issuer.giro, MAX.GiroEmis));
    emisor.ele('Acteco', {}, input.issuer.activityCode);
    emisor.ele('DirOrigen', {}, latin1('DirOrigen', input.origin.address));
    emisor.ele('CmnaOrigen', {}, latin1('CmnaOrigen', input.origin.comuna));
    if (input.origin.city) emisor.ele('CiudadOrigen', {}, latin1('CiudadOrigen', input.origin.city));

    // The receptor in the schema's order: RUT, name, giro, then the address — its street and its
    // comuna, the locality of a Chilean address. The numbering stopped a factura whose buyer lacks
    // either, or states one longer than the schema takes (`markets/cl/documents.ts`), before a
    // folio was drawn for it; a note may carry them, and does when the buyer has them.
    const receptor = encabezado.ele('Receptor');
    receptor.ele('RUTRecep', {}, this.buyerRut(buyer));
    receptor.ele('RznSocRecep', {}, bounded('RznSocRecep', buyer.name, MAX.RznSocRecep));
    receptor.ele('GiroRecep', {}, bounded('GiroRecep', this.buyerGiro(buyer), MAX.GiroRecep));
    if (buyer.address) receptor.ele('DirRecep', {}, latin1('DirRecep', buyer.address));
    if (buyer.city) receptor.ele('CmnaRecep', {}, latin1('CmnaRecep', buyer.city));

    this.totals(encabezado.ele('Totales'), invoice, documentType);

    const lines = this.lines(invoice);
    for (const [index, line] of lines.entries()) this.detail(documento.ele('Detalle'), line, index + 1);
    this.globalDiscounts(documento, lines);

    // ── A note refers to the DTE it corrects ────────────────────────────────────────────
    //
    // The SII's `Referencia`: which document (`TpoDocRef`, `FolioRef`, `FchRef`) and what the note
    // does to it (`CodRef`: 1 annuls it, 2 corrects its text, 3 corrects its amounts). The schema
    // puts it after `Detalle` and the global discounts, before the timbre. `FolioRef` is the folio
    // the SII granted, as the referenced document recorded it when it was issued: never read back
    // out of the formatted number, which is how a reference ended up naming other digits.
    if (input.modifies) {
      const referencia = documento.ele('Referencia');
      referencia.ele('NroLinRef', {}, '1');
      if (!input.modifies.documentType) throw new BadRequestError('einvoicing.modified_document_has_no_authority_type');
      referencia.ele('TpoDocRef', {}, input.modifies.documentType);
      referencia.ele('FolioRef', {}, String(requiredSequence(input.modifies)));
      referencia.ele('FchRef', {}, input.modifies.issueDate);
      referencia.ele('CodRef', {}, requiredReasonCode(input.modifies, invoice.adjustmentReason ?? 'OTHER'));
      if (input.modifies.reasonText) referencia.ele('RazonRef', {}, bounded('RazonRef', input.modifies.reasonText, MAX.RazonRef));
    }

    // The timbre as it was sealed: the same characters, so the seal verifies over what is written.
    // Its `FRMT` in lines of 76, as the Instructivo asks of the timbre's base64 (A.2.4): the seal is
    // computed over `DD` alone, and a base64 value means the same with its line feeds.
    const ted = documento.ele('TED').att('version', '1.0');
    ted.raw(timbre.dd);
    ted.ele('FRMT', { algoritmo: 'SHA1withRSA' }, base64Lines(timbre.frmt));
    documento.ele('TmstFirma', {}, input.signedAt);

    // A line feed after every tag, as the SII asks of what it receives («se debe evitar enviar el
    // archivo XML como un único texto continuo», Instructivo, A.3.1), and before the document is
    // signed: the signature covers these characters, so they are never added afterwards. An element
    // that holds text keeps it on its line; the timbre's `DD` stays as it was sealed.
    return root.end({ pretty: true, indent: '', newline: '\n' });
  }

  /**
   * The authority's type the document was numbered as — recorded at issuance by the market's own
   * rule (`markets/<cc>/documents.ts`), never decided again here: two copies of the rule is how a
   * document ends up numbered from one range and built as another type.
   */
  documentType(invoice: Invoice): string {
    return issuedDocumentType(invoice, ['33', '34', '56', '61']);
  }

  /**
   * `Totales`, with what each type takes (Formato DTE v2.5, fields 107–112; «0: no corresponde»).
   *
   * The exenta (34) states its exempt amount and its total, and no net amount, rate or VAT: the
   * three «no corresponden» there, and a 34 that bears VAT is not a 34 — the market's rule gives
   * a sale with VAT the 33 (`markets/cl/documents.ts`). The others state the net amount, the rate and
   * the VAT when they bear VAT, and the exempt amount when part of them is exempt.
   *
   * The rate is the one the taxed lines were charged at. It was the first line's rate, or 19 when no
   * line bore tax: a figure nobody computed, on every document without VAT.
   */
  private totals(totales: xmlbuilder.XMLElement, invoice: Invoice, documentType: string): void {
    const exempt = roundToCurrency(invoice.exemptTotal, 'CLP');
    if (documentType === '34') {
      if (roundToCurrency(invoice.tax, 'CLP') !== 0 || roundToCurrency(invoice.taxedTotal, 'CLP') !== 0) {
        throw new BadRequestError('einvoicing.cl.exempt_invoice_bears_vat');
      }
      totales.ele('MntExe', {}, this.pesos('MntExe', invoice.exemptTotal));
      totales.ele('MntTotal', {}, this.pesos('MntTotal', invoice.total));
      return;
    }
    const taxed = roundToCurrency(invoice.taxedTotal, 'CLP');
    if (taxed !== 0) totales.ele('MntNeto', {}, this.pesos('MntNeto', invoice.taxedTotal));
    if (exempt !== 0) totales.ele('MntExe', {}, this.pesos('MntExe', invoice.exemptTotal));
    if (taxed !== 0) {
      totales.ele('TasaIVA', {}, this.vatRate(invoice));
      totales.ele('IVA', {}, this.pesos('IVA', invoice.tax));
    }
    totales.ele('MntTotal', {}, this.pesos('MntTotal', invoice.total));
  }

  /**
   * One `Detalle`, in the schema's order. An exempt or zero-rated line says so (`IndExe` 1: «no
   * afecto o exento de IVA»), which is what the SII adds up as `MntExe`. The unit price keeps its
   * decimals (the schema takes six): rounded, `MontoItem` is no longer `QtyItem × PrcItem` less the
   * discount, which the SII checks. A description longer than `NmbItem` takes goes whole in
   * `DscItem`, the name being its first 80 characters, rather than cut with nothing said.
   */
  private detail(detalle: xmlbuilder.XMLElement, line: InvoiceLineItem, number: number): void {
    detalle.ele('NroLinDet', {}, String(number));
    const code = line.fiscalCodes?.['codigoItem'];
    if (code) {
      const identifier = detalle.ele('CdgItem');
      identifier.ele('TpoCodigo', {}, 'INT1');
      identifier.ele('VlrCodigo', {}, bounded('VlrCodigo', code, MAX.VlrCodigo));
    }
    if (!isTaxed(line)) detalle.ele('IndExe', {}, '1');
    const description = latin1('NmbItem', line.description.trim());
    detalle.ele('NmbItem', {}, firstCharacters(description, MAX.NmbItem));
    if (description.length > MAX.NmbItem) detalle.ele('DscItem', {}, bounded('DscItem', description, MAX.DscItem));
    detalle.ele('QtyItem', {}, decimal(line.quantity, 6));
    detalle.ele('PrcItem', {}, decimal(line.price, 6));
    if (roundToCurrency(line.discountAmount, 'CLP') !== 0) {
      detalle.ele('DescuentoMonto', {}, this.pesos('DescuentoMonto', line.discountAmount));
    }
    detalle.ele('MontoItem', {}, this.pesos('MontoItem', line.lineSubtotal));
  }

  /**
   * The document's discount, as the SII takes one (`DscRcgGlobal`): what it took off the taxed
   * lines, and, apart, what it took off the exempt ones (`IndExeDR` 1). Without it `MntNeto` is not
   * the sum of the lines, and the SII checks that it is.
   */
  private globalDiscounts(documento: xmlbuilder.XMLElement, lines: InvoiceLineItem[]): void {
    const shares = [
      { exempt: false, amount: lines.filter(isTaxed).reduce((sum, line) => sum + Number(line.documentDiscountAmount), 0) },
      { exempt: true, amount: lines.filter((line) => !isTaxed(line)).reduce((sum, line) => sum + Number(line.documentDiscountAmount), 0) },
    ].filter((share) => roundToCurrency(share.amount, 'CLP') !== 0);
    for (const [index, share] of shares.entries()) {
      const discount = documento.ele('DscRcgGlobal');
      discount.ele('NroLinDR', {}, String(index + 1));
      discount.ele('TpoMov', {}, 'D');
      discount.ele('TpoValor', {}, '$');
      discount.ele('ValorDR', {}, this.pesos('ValorDR', share.amount));
      if (share.exempt) discount.ele('IndExeDR', {}, '1');
    }
  }

  /**
   * `TasaIVA`: the one rate the taxed lines bear, as a percentage with up to two decimals — the
   * stored fraction times one hundred, computed exactly (`multiplyAmount`), not through a double.
   */
  private vatRate(invoice: Invoice): string {
    const rates = [...new Set(this.lines(invoice).filter(isTaxed).map((line) => multiplyAmount(Number(line.taxRate), 100, 2)))];
    if (rates.length !== 1) throw new BadRequestError('einvoicing.cl.vat_rate_not_single', { rates: rates.join(', ') || '—' });
    return String(rates[0]);
  }

  /** The document's lines: a DTE names at least one, and its first is the timbre's `IT1`. */
  private lines(invoice: Invoice): InvoiceLineItem[] {
    const lines = invoice.lineItems ?? [];
    if (lines.length === 0) throw new BadRequestError('einvoicing.cl.document_without_lines');
    return lines;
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
  private buyerRut(buyer: DocumentBuyer): string {
    const rut = siiRut(requireBuyerDocument('sii', buyer, { code: 'RUT', country: 'CL' }));
    if (!rut) throw new BadRequestError('einvoicing.cl.customer_customer_has_no_rut', { customer: buyer.name });
    return rut;
  }

  private issuerRut(organization: Organization): string {
    const rut = siiRut(organization.taxId);
    if (!rut) throw new BadRequestError('einvoicing.cl.organization_has_no_rut_sii_does');
    return rut;
  }

  /** A whole number of pesos, written without a separator; an amount with cents is refused by field. */
  private pesos(field: string, value: number): string {
    const amount = Number(value);
    if (!Number.isFinite(amount) || roundToCurrency(amount, 'CLP') !== amount) {
      throw new BadRequestError('einvoicing.cl.amount_not_whole_pesos', { field, amount: String(value) });
    }
    return String(amount);
  }

  /**
   * What makes the document one the SII can take, before a character of it is written: a peso
   * document, and a folio its authorisation covers — the SII verifies the timbre against the key it
   * issued with that range, so the two are one fact and not two. The authorisation was checked
   * against the company, the type and the range when it was read (`assertAuthorises`).
   */
  private assertIssuable(input: SiiBuildInput): void {
    if (input.invoice.currencyCode !== 'CLP') {
      throw new BadRequestError('einvoicing.cl.currency_not_supported', { currency: input.invoice.currencyCode });
    }
    if (input.folio < input.authorisation.from || input.folio > input.authorisation.to) {
      throw new BadRequestError('einvoicing.cl.folio_folio_outside_authorised_range_from', {
        folio: input.folio,
        from: input.authorisation.from,
        to: input.authorisation.to,
      });
    }
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(input.signedAt)) {
      throw new BadRequestError('einvoicing.cl.signing_time_not_local_timestamp', { value: input.signedAt });
    }
  }

  /** `YYYY-MM-DD`: the calendar day the document was issued on, as its date column holds it. */
  private date(value: Date | string): string {
    return typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);
  }
}

const SII_NS = 'http://www.sii.cl/SiiDte';
const XSI_NS = 'http://www.w3.org/2001/XMLSchema-instance';

/** The document's key: its type and its folio, which is its identity before the SII (`33-150`). */
export function siiDocumentKey(documentType: string, folio: number): string {
  return `${documentType}-${folio}`;
}

/** The `ID` of its `Documento`, which its signature references: `DTE-33-150`. */
export function siiDocumentId(documentKey: string): string {
  return `DTE-${documentKey}`;
}

/** Taxed at a rate: what is not is exempt, zero-rated included (`tax-engine`, `exemptTotal`). */
function isTaxed(line: InvoiceLineItem): boolean {
  return line.taxTreatment === TaxTreatment.TAXED && Number(line.taxRate) > 0;
}

/**
 * The text, refused by field and character when ISO-8859-1 does not have one — or has it only as a
 * control character, which XML does not take.
 */
function latin1(field: string, value: string): string {
  for (const character of value) {
    const code = character.codePointAt(0) as number;
    const control = (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || (code >= 0x7f && code <= 0x9f);
    if (code > 0xff || control) {
      throw new BadRequestError('einvoicing.cl.character_not_in_latin1', {
        field,
        character,
        codePoint: `U+${code.toString(16).toUpperCase().padStart(4, '0')}`,
      });
    }
  }
  return value;
}

/** The text in ISO-8859-1, refused when longer than the element takes: never cut with nothing said. */
function bounded(field: string, value: string, maxLength: number): string {
  const text = latin1(field, value.trim());
  if (text.length > maxLength) throw new BadRequestError('einvoicing.cl.text_too_long', { field, maxLength });
  return text;
}

/** The first characters of a text the format itself cuts (the timbre's glosses, `NmbItem`). */
function firstCharacters(value: string, count: number): string {
  return value.slice(0, count).trimEnd();
}

/** The five entities XML predefines, in the timbre's text (Instructivo, A.2.4). */
function timbreText(value: string): string {
  return value.replace(/[&<>"']/g, (character) => TIMBRE_ENTITIES[character]);
}

const TIMBRE_ENTITIES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

/** A quantity or a price, with no more decimals than it has and at most `places`. */
function decimal(value: number, places: number): string {
  return String(Number(Number(value).toFixed(places)));
}
