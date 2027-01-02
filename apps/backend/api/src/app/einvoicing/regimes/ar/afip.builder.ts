import { Invoice } from '../../../invoices/entities/invoice.entity';
import { Organization } from '../../../organizations/entities/organization.entity';
import { roundToCurrency } from '../../../common/money';
import { BadRequestError } from '../../../i18n/localized.exception';
import { buyerFiscalFieldProblems } from '../../../markets';
import { regimeBuyerDocument } from '../buyer-document';
import type { DocumentBuyer } from '../document-buyer';
import { issuedDocumentType } from '../fiscal-number';
import { ModifiedDocumentReference } from '../modified-document';
import * as forge from 'node-forge';

/** The AFIP's `DocTipo` for a buyer who stated no document: «consumidor final». */
const UNIDENTIFIED_BUYER = 99;

/**
 * Argentina — AFIP, WSFEv1.
 *
 * ## Why this one looks nothing like the other six
 *
 * Argentina does not receive a document. The other regimes build an XML, sign it and send it; AFIP
 * takes a **structure of fields** through a SOAP method (`FECAESolicitar`) and answers with a
 * *CAE* — Código de Autorización Electrónico — plus its expiry. The taxpayer then prints or sends
 * whatever they like, as long as it carries the CAE. So there is no document to seal here: the
 * signature happens one level up, in the authentication.
 *
 * That authentication is the other peculiarity. `WSAA` takes a CMS/PKCS#7 signed *login ticket
 * request*, signed with the taxpayer's certificate, and returns a token and a signature valid for
 * twelve hours which every business call then carries. Two services, two protocols, one
 * certificate — and a ticket requested twice inside its validity window is rejected, so the ticket
 * has to be cached rather than requested per document.
 *
 * *Verificar con contabilidad/legal*: `CbteTipo` (1 factura A, 6 factura B, 11 factura C, 3/8/13
 * notas de crédito) depends on the seller's and buyer's VAT condition, and `Concepto` (1 productos,
 * 2 servicios, 3 ambos) on what was sold. Both come from the tenant's fiscal profile and the
 * document, and neither is guessed here.
 */
export interface AfipBuildInput {
  invoice: Invoice;
  organization: Organization;
  /** The buyer as the document froze them (L-8b2). */
  buyer: DocumentBuyer;
  /** Set on a nota de crédito or de débito: the comprobante it is associated with. */
  modifies?: ModifiedDocumentReference | null;
  /** Punto de venta, four digits, assigned by AFIP per establishment. */
  salesPoint: number;
  /** The number AFIP expects next in this point of sale and document type. */
  nextNumber: number;
}

/** What `FECAESolicitar` receives. Field names are AFIP's own, so they read against its manual. */
export interface AfipRequest {
  FeCabReq: { CantReg: number; PtoVta: number; CbteTipo: number };
  FeDetReq: {
    Concepto: number;
    DocTipo: number;
    DocNro: number;
    CbteDesde: number;
    CbteHasta: number;
    CbteFch: string;
    ImpTotal: number;
    ImpTotConc: number;
    ImpNeto: number;
    ImpOpEx: number;
    ImpIVA: number;
    ImpTrib: number;
    MonId: string;
    MonCotiz: number;
    /**
     * The buyer's VAT condition, by AFIP's code (`FEParamGetCondicionIvaReceptor`): mandatory under
     * RG 5616, after `MonCotiz` and `CanMisMonExt` and before `CbtesAsoc` in `FECAEDetRequest`.
     */
    CondicionIVAReceptorId: number;
    Iva?: { Id: number; BaseImp: number; Importe: number }[];
    CbtesAsoc?: AfipAssociatedDocument[];
  }[];
}

/**
 * `CbtesAsoc`: the comprobante a note is associated with, as AFIP names it.
 *
 * AFIP publishes no catalogue of reasons — a note states its concept in its own lines — but it does
 * require the document being corrected: its type, its punto de venta and its number. A note that
 * carries no association is rejected, and one AFIP accepted would be a credit against nothing.
 */
export interface AfipAssociatedDocument {
  Tipo: number;
  PtoVta: number;
  Nro: number;
  /** The issuer's CUIT, which AFIP accepts and matches when it is stated. */
  Cuit?: string;
  /** `AAAAMMDD`, the associated document's own issue date. */
  CbteFch?: string;
}

export class AfipBuilder {
  /**
   * The request, and the barcode the printed document has to carry.
   *
   * AFIP's barcode is CUIT + document type + point of sale + CAE + CAE expiry + a modulus-10
   * check digit, and it is what an inspector reads off a printed invoice. The CAE is not known
   * until AFIP answers, so it is computed afterwards from the response.
   */
  build(input: AfipBuildInput): AfipRequest {
    this.assertIssuable(input);
    const { invoice } = input;
    const currency = invoice.currencyCode ?? 'ARS';
    const round = (value: number) => roundToCurrency(value, currency);

    const associated = this.associated(input);
    const net = round(invoice.taxedTotal ?? invoice.subtotal);
    const exempt = round(invoice.exemptTotal ?? 0);
    const vat = round(invoice.tax ?? 0);

    return {
      FeCabReq: {
        CantReg: 1,
        PtoVta: input.salesPoint,
        CbteTipo: this.documentType(invoice),
      },
      FeDetReq: [
        {
          // `1` productos, `2` servicios, `3` ambos. A services document also needs the service
          // period dates, which AFIP validates against the issue date.
          Concepto: this.concept(invoice),
          ...this.buyerDocument(input.buyer),
          CbteDesde: input.nextNumber,
          CbteHasta: input.nextNumber,
          CbteFch: this.yyyymmdd(invoice.issueDate),
          ImpTotal: round(invoice.total),
          // Net not subject to tax — a concept outside VAT's scope, which is not the same as
          // exempt and AFIP reconciles them separately.
          ImpTotConc: 0,
          ImpNeto: net,
          ImpOpEx: exempt,
          ImpIVA: vat,
          // Other taxes: internal taxes and municipal charges, which ride separately from VAT.
          ImpTrib: round(invoice.excise ?? 0),
          MonId: currency === 'ARS' ? 'PES' : this.currencyCode(currency),
          MonCotiz: currency === 'ARS' ? 1 : Number(invoice.exchangeRate ?? 1),
          CondicionIVAReceptorId: this.receiverCondition(input.buyer),
          ...(associated ? { CbtesAsoc: associated } : {}),
          ...(vat > 0
            ? {
                Iva: [
                  {
                    // AFIP's `Id`: 5 is 21 %, 4 is 10.5 %, 6 is 27 %. Derived from the rate the
                    // document actually bears rather than assumed.
                    Id: this.vatId(invoice),
                    BaseImp: net,
                    Importe: vat,
                  },
                ],
              }
            : {}),
        },
      ],
    };
  }

  /**
   * The barcode AFIP requires on the printed document.
   *
   * CUIT(11) + tipo(2) + punto de venta(4) + CAE(14) + vencimiento(8) + check digit, where the
   * check is modulus 10 over the rest: odd positions summed, even positions summed and tripled.
   */
  barcode(input: {
    cuit: string;
    documentType: number;
    salesPoint: number;
    cae: string;
    caeExpiry: string;
  }): string {
    const body = [
      input.cuit.replace(/\D/g, '').padStart(11, '0'),
      String(input.documentType).padStart(2, '0'),
      String(input.salesPoint).padStart(4, '0'),
      input.cae.replace(/\D/g, '').padStart(14, '0'),
      input.caeExpiry.replace(/\D/g, '').slice(0, 8),
    ].join('');

    return `${body}${this.modulus10(body)}`;
  }

  /**
   * Modulus 10: odd positions summed, even positions summed and multiplied by three, and the
   * digit that takes the total to the next multiple of ten.
   */
  modulus10(digits: string): string {
    let odd = 0;
    let even = 0;
    for (let index = 0; index < digits.length; index++) {
      // Positions are counted from one, so index 0 is position 1 — odd.
      if ((index + 1) % 2 === 1) odd += Number(digits[index]);
      else even += Number(digits[index]);
    }
    const total = odd * 3 + even;
    return String((10 - (total % 10)) % 10);
  }

  /**
   * AFIP's `CbteTipo`, as the document was numbered by the market's own rule — the class (A, B, C)
   * follows from the issuer's and the buyer's VAT condition, decided once at issuance
   * (`markets/ar/documents.ts`) and never again here.
   *
   * Facturas `1`/`6`/`11`, notas de débito `2`/`7`/`12`, notas de crédito `3`/`8`/`13`: nine types
   * and one request shape, because to AFIP a note differs from an invoice only in its type and in
   * the comprobante it is associated with.
   */
  documentType(invoice: Invoice): number {
    return Number(issuedDocumentType(invoice, ['1', '2', '3', '6', '7', '8', '11', '12', '13']));
  }


  /**
   * The comprobante a note is associated with, or nothing on an invoice.
   *
   * Refuses rather than omits: AFIP rejects a note with no `CbtesAsoc`, and a note that names no
   * document is the failure the association exists to prevent (FAC-INV-05 / MP-10).
   */
  private associated(input: AfipBuildInput): AfipAssociatedDocument[] | undefined {
    if (!NOTE_TYPES.has(this.documentType(input.invoice))) return undefined;
    if (!input.modifies) {
      throw new BadRequestError('einvoicing.note_must_name_the_document_it_modifies', {
        document: input.invoice.invoiceNumber ?? '',
      });
    }

    const reference = input.modifies;
    // AFIP counts a number within a punto de venta, so both are stated as the authority granted
    // them — read from what was recorded at issuance, never parsed back out of a formatted number.
    const salesPoint = Number((reference.series ?? '').replace(/\D/g, ''));
    const number = reference.sequence ?? 0;
    if (!salesPoint || !number) {
      throw new BadRequestError('einvoicing.modified_document_has_no_authority_number');
    }

    return [
      {
        Tipo: Number(reference.documentType ?? 0),
        PtoVta: salesPoint,
        Nro: number,
        Cuit: (input.organization.taxId ?? '').replace(/\D/g, '') || undefined,
        CbteFch: this.yyyymmdd(reference.issueDate),
      },
    ];
  }

  /**
   * `CondicionIVAReceptorId`: the condition the buyer answered and the document froze (L-8b3b). The
   * request carried none, which AFIP rejects since RG 5616 (10245, 10246). A document whose buyer
   * has not answered, or answered a code AFIP does not publish (10242), is refused here by the same
   * rule the numbering applied, naming the field — never sent with a condition supplied for it.
   */
  private receiverCondition(buyer: DocumentBuyer): number {
    const [problem] = buyerFiscalFieldProblems('AR', { kind: buyer.kind, taxId: buyer.identity?.taxId }, buyer.fiscalProfile);
    if (problem) {
      throw new BadRequestError(problem.reason === 'required' ? 'invoices.buyer_fiscal_field_missing' : 'invoices.buyer_fiscal_field_invalid', {
        field: problem.label,
        authority: 'AFIP',
      });
    }
    return Number(buyer.fiscalProfile['condicionIva']);
  }

  /**
   * `DocTipo` and `DocNro`: the code the catalogue gives the buyer's document (`80` CUIT, `96` DNI)
   * with its number, or `99` with `0` — the AFIP's consumidor final, who stated no document — for a
   * buyer the document names by no number. Only then: a passport went as `99` with its digits as
   * the number, a consumidor final the AFIP was told it could identify (L-8b2). A document the AFIP
   * is given no code for is refused by name.
   */
  private buyerDocument(buyer: DocumentBuyer): { DocTipo: number; DocNro: number } {
    const named = regimeBuyerDocument('afip', 'AR', buyer);
    if (!named) return { DocTipo: UNIDENTIFIED_BUYER, DocNro: 0 };
    return { DocTipo: Number(named.code), DocNro: Number(named.taxId.replace(/\D/g, '')) };
  }

  /** `1` productos, `2` servicios, `3` ambos. */
  private concept(invoice: Invoice): number {
    const lines = invoice.lineItems ?? [];
    const hasService = lines.some((line) => line.isService);
    const hasGoods = lines.some((line) => !line.isService);
    if (hasService && hasGoods) return 3;
    return hasService ? 2 : 1;
  }

  /** AFIP's VAT rate identifiers. */
  private vatId(invoice: Invoice): number {
    const rate = Math.round(
      ((invoice.lineItems ?? []).find((line) => Number(line.taxAmount ?? 0) > 0)?.taxRate ?? 0.21) *
        1000,
    );
    if (rate === 105) return 4;
    if (rate === 270) return 6;
    if (rate === 50) return 8;
    if (rate === 25) return 9;
    return 5;
  }

  /** AFIP uses its own currency list; `PES` for the peso and `DOL` for the US dollar. */
  private currencyCode(currency: string): string {
    return currency === 'USD' ? 'DOL' : currency;
  }

  private assertIssuable(input: AfipBuildInput): void {
    if ((input.organization.taxId ?? '').replace(/\D/g, '').length !== 11) {
      throw new BadRequestError('einvoicing.ar.organization_has_no_valid_cuit_afip');
    }
    if (!input.salesPoint || input.salesPoint < 1) {
      throw new BadRequestError('einvoicing.ar.point_sale_afip_assigned_establishment_missing');
    }
    if (!input.nextNumber || input.nextNumber < 1) {
      throw new BadRequestError('einvoicing.ar.document_number_afip_expects_next_missing');
    }
  }

  private yyyymmdd(value: Date | string): string {
    return (typeof value === 'string' ? value : value.toISOString()).slice(0, 10).replace(/-/g, '');
  }
}

/**
 * The WSAA login ticket request, which is the thing that actually gets signed in Argentina.
 *
 * Not part of the builder because it is not about a document: it is the authentication every
 * business call rides on, valid for twelve hours, and requesting a second one inside that window
 * is rejected — so it is cached, and the caching is what makes it work rather than an
 * optimisation.
 */
export function loginTicketRequest(service: string, now: Date = new Date()): string {
  const uniqueId = Math.floor(now.getTime() / 1000);
  // AFIP checks that the generation time is not in the future and the expiry not more than
  // twenty-four hours out. Ten minutes of slack absorbs clock skew between us and them.
  const generation = new Date(now.getTime() - 10 * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const expiration = new Date(now.getTime() + 12 * 3_600_000).toISOString().replace(/\.\d{3}Z$/, 'Z');

  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<loginTicketRequest version="1.0">` +
    `<header>` +
    `<uniqueId>${uniqueId}</uniqueId>` +
    `<generationTime>${generation}</generationTime>` +
    `<expirationTime>${expiration}</expirationTime>` +
    `</header>` +
    `<service>${service}</service>` +
    `</loginTicketRequest>`
  );
}

/**
 * The CMS/PKCS#7 envelope WSAA expects, signed with the taxpayer's certificate.
 *
 * Node has no PKCS#7 signing in `crypto`, and `node-forge` — already a dependency, already used to
 * parse the taxpayer's PKCS#12 — does. The result is base64 DER, which is what the SOAP call
 * carries.
 */
export function signLoginTicket(
  ticketXml: string,
  certificatePem: string,
  privateKeyPem: string,
): string {
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(ticketXml, 'utf8');
  p7.addCertificate(certificatePem);
  p7.addSigner({
    key: forge.pki.privateKeyFromPem(privateKeyPem),
    certificate: certificatePem,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: new Date().toISOString() },
    ],
  });
  p7.sign();
  return forge.util.encode64(forge.asn1.toDer(p7.toAsn1()).getBytes());
}

/**
 * The `CbteTipo` values that are notes: A, B and C, débito and crédito.
 *
 * A note is told from an invoice by its type alone, and every one of these must name the
 * comprobante it corrects.
 */
const NOTE_TYPES: ReadonlySet<number> = new Set([2, 3, 7, 8, 12, 13]);
