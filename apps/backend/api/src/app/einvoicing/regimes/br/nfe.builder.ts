import * as xmlbuilder from 'xmlbuilder';
import { Invoice, InvoiceType } from '../../../invoices/entities/invoice.entity';
import { Organization } from '../../../organizations/entities/organization.entity';
import { roundToCurrency } from '../../../common/money';
import { BadRequestError } from '../../../i18n/localized.exception';
import { fiscalConsecutive, issuedDocumentType } from '../fiscal-number';
import { ModifiedDocumentReference, requiredKey } from '../modified-document';
import { regimeBuyerDocument } from '../buyer-document';
import type { DocumentBuyer } from '../document-buyer';

/**
 * Brazil — Nota Fiscal Eletrônica 4.00, SEFAZ.
 *
 * ## The chave de acesso
 *
 * Forty-four digits: state code, year and month, issuer CNPJ, model, series, number, emission
 * type, a numeric code, and a check digit over the other forty-three by modulus 11 with weights
 * cycling 2..9 from the right. As in Ecuador the two edge remainders matter — 0 and 1 both give a
 * check digit of 0 here, which is not the same rule as Ecuador's, and using one country's rule for
 * the other produces keys that are wrong roughly one time in six.
 *
 * ## Signed on `infNFe`, not on the envelope
 *
 * The signature's reference must be `#NFe<chave>`, the id of the `infNFe` element. SEFAZ
 * recomputes the digest over that element alone. A signature over the envelope is structurally
 * valid XML-DSig and is rejected on receipt, which is why `XmlSignatureService` takes the
 * reference explicitly rather than defaulting to the whole document.
 *
 * ## The state matters
 *
 * SEFAZ is not federal. Each state runs its own web service and its own authorisation, so the
 * issuer's UF decides both the first two digits of the key and where the document is sent.
 *
 * *Verificar con contabilidad/legal*: `NCM` and `CFOP` classify what is sold and how the operation
 * is treated, and both come from the product and the operation rather than from this code. ICMS
 * has some twenty situation codes (`CST`), and which applies depends on the taxpayer's regime and
 * the destination state — this writes what the tenant configured and refuses to guess.
 */
export interface NfeBuildInput {
  invoice: Invoice;
  organization: Organization;
  /** The buyer as the document froze them (L-8b2). */
  buyer: DocumentBuyer;
  /** Set on a devolução or a complementar: the NF-e it refers to, by its chave de acesso. */
  modifies?: ModifiedDocumentReference | null;
  /** IBGE code of the issuer's state — `35` São Paulo, `33` Rio de Janeiro. */
  stateCode: string;
  /** IBGE code of the issuing municipality, seven digits. */
  municipalityCode: string;
  /** `1` produção, `2` homologação. */
  environment: '1' | '2';
  /** The série, which the taxpayer runs per establishment. */
  series: string;
  /** Eight digits the issuer chooses, part of the key. */
  numericCode: string;
}

export class NfeBuilder {
  build(input: NfeBuildInput): { xml: string; accessKey: string } {
    this.assertIssuable(input);
    const accessKey = this.accessKey(input);
    return { xml: this.nfe(input, accessKey), accessKey };
  }

  /**
   * `cUF(2) AAMM(4) CNPJ(14) mod(2) serie(3) nNF(9) tpEmis(1) cNF(8) cDV(1)`.
   */
  /**
   * The NF-e model code.
   *
   * `55` is the NF-e proper. `65` is the NFC-e — the consumer note — which is a different document
   * with its own authorisation, its own série and a QR code this builder does not produce, so it is
   * not offered rather than being produced incorrectly.
   *
   * A Brazilian credit or debit note is not a document type at all: it is an NF-e of `finNFe` 4
   * (devolução) or `finNFe` 2 (complementar), both still model `55`, and both referring through
   * `NFref/refNFe` to the NF-e they correct.
   */
  documentType(invoice: Invoice): string {
    return issuedDocumentType(invoice, ['55']);
  }

  /** A note must name the NF-e it corrects: the SEFAZ refuses one that does not, and so does this. */
  private requireModified(input: NfeBuildInput): ModifiedDocumentReference {
    if (!input.modifies) {
      throw new BadRequestError('einvoicing.note_must_name_the_document_it_modifies', {
        document: input.invoice.invoiceNumber ?? '',
      });
    }
    return input.modifies;
  }

  accessKey(input: NfeBuildInput): string {
    const { invoice, organization } = input;
    const issueDate = this.iso(invoice.issueDate);

    const body = [
      input.stateCode.padStart(2, '0'),
      `${issueDate.slice(2, 4)}${issueDate.slice(5, 7)}`,
      (organization.taxId ?? '').replace(/\D/g, '').padStart(14, '0').slice(0, 14),
      // `55` NF-e. `65` is the consumer NFC-e, which is a different document with its own rules.
      '55',
      input.series.replace(/\D/g, '').padStart(3, '0').slice(0, 3),
      this.documentNumber(fiscalConsecutive(invoice)),
      // `1` emissão normal.
      '1',
      input.numericCode.replace(/\D/g, '').padStart(8, '0').slice(0, 8),
    ].join('');

    return `${body}${this.modulus11(body)}`;
  }

  /**
   * Modulus 11, weights 2..9 cycling from the right.
   *
   * Both remainders below 2 give 0 — unlike Ecuador, where a remainder of 1 gives 1. Reusing one
   * country's rule for the other produces a wrong key about one time in six, which is frequent
   * enough to be noticed in production and rare enough to pass a small test suite.
   */
  modulus11(digits: string): string {
    let total = 0;
    let weight = 2;
    for (let index = digits.length - 1; index >= 0; index--) {
      total += Number(digits[index]) * weight;
      weight = weight === 9 ? 2 : weight + 1;
    }
    const remainder = total % 11;
    return remainder < 2 ? '0' : String(11 - remainder);
  }

  private nfe(input: NfeBuildInput, accessKey: string): string {
    const { invoice, organization, buyer } = input;
    const currency = invoice.currencyCode ?? 'BRL';
    const amount = (value: number) => roundToCurrency(value, currency).toFixed(2);

    const root = xmlbuilder.create('NFe', { encoding: 'UTF-8' }).att('xmlns', NFE_NS);
    // The signature references this id. Signing the envelope instead is rejected on receipt.
    const inf = root.ele('infNFe').att('Id', `NFe${accessKey}`).att('versao', '4.00');

    const ide = inf.ele('ide');
    ide.ele('cUF', {}, input.stateCode.padStart(2, '0'));
    ide.ele('cNF', {}, accessKey.slice(35, 43));
    ide.ele('natOp', {}, NATURE[purposeOf(invoice)]);
    ide.ele('mod', {}, '55');
    ide.ele('serie', {}, String(Number(input.series.replace(/\D/g, '') || 1)));
    ide.ele('nNF', {}, String(Number(this.documentNumber(fiscalConsecutive(invoice)))));
    ide.ele('dhEmi', {}, this.timestamp(invoice.issueDate));
    // `1` saída, `0` entrada. A sale and a complemento accompany goods leaving the establishment;
    // a devolução is the goods coming back in, and declaring that as a saída states the opposite of
    // what happened.
    //
    // *Verificar con contabilidad/legal*: a return is often documented by the buyer's own NF-e de
    // saída instead; this is the note the SELLER issues, which is an entrada.
    ide.ele('tpNF', {}, purposeOf(invoice) === 'CREDIT_NOTE' ? '0' : '1');
    // `1` operação interna, `2` interestadual. Decided by the two states, not by the seller.
    ide.ele('idDest', {}, this.destination(input));
    ide.ele('cMunFG', {}, input.municipalityCode);

    // ── The NF-e this one refers to ────────────────────────────────────────────────────────
    //
    // A devolução and a complementar are only intelligible beside the NF-e they correct, and the
    // SEFAZ reads that from `NFref/refNFe`: the 44-digit chave de acesso of the referenced
    // document. The builder wrote none (FAC-INV-05 / MP-10), so a return was authorised as an
    // operation of its own, referring to nothing.
    //
    // Its place in the sequence is fixed: after `cMunFG` and before `tpImp`. The signature covers
    // `infNFe`, so an element out of order is a rejection on receipt.
    if (purposeOf(invoice) !== 'INVOICE') {
      ide.ele('NFref').ele('refNFe', {}, requiredKey(this.requireModified(input)));
    }

    ide.ele('tpImp', {}, '1');
    ide.ele('tpEmis', {}, '1');
    ide.ele('cDV', {}, accessKey.slice(-1));
    ide.ele('tpAmb', {}, input.environment);
    // `1` normal, `2` complementar, `4` devolução de mercadoria.
    ide.ele('finNFe', {}, PURPOSE_CODE[purposeOf(invoice)]);
    ide.ele('indFinal', {}, '1');
    ide.ele('indPres', {}, '1');
    ide.ele('procEmi', {}, '0');
    ide.ele('verProc', {}, 'virtex-1.0');

    const emit = inf.ele('emit');
    emit.ele('CNPJ', {}, (organization.taxId ?? '').replace(/\D/g, ''));
    emit.ele('xNome', {}, organization.legalName);
    const emitAddress = emit.ele('enderEmit');
    emitAddress.ele('xLgr', {}, organization.address ?? '');
    emitAddress.ele('xBairro', {}, organization.city ?? '');
    emitAddress.ele('cMun', {}, input.municipalityCode);
    emitAddress.ele('xMun', {}, organization.city ?? '');
    emitAddress.ele('UF', {}, organization.state ?? '');
    emitAddress.ele('CEP', {}, (organization.postalCode ?? '').replace(/\D/g, ''));
    // Inscrição estadual: the state registration, which a taxpayer selling goods must hold.
    emit.ele('IE', {}, organization.fiscalProfile?.['inscricaoEstadual'] ?? '');
    // `1` simples nacional, `3` regime normal.
    emit.ele('CRT', {}, organization.fiscalProfile?.['crt'] ?? '3');

    const dest = inf.ele('dest');
    // The element is the code the catalogue gives the document the invoice froze (`CPF`, `CNPJ`),
    // with the number in its stored form. It used to fall back to `CPF` for any document the NF-e
    // has no element for, so a passport went in the CPF's place (L-8b2); such a document is now
    // refused by name, and a buyer with no number before the document is built (`assertIssuable`).
    const buyerDocument = regimeBuyerDocument('nfe', organization.country, buyer);
    if (!buyerDocument) {
      throw new BadRequestError('einvoicing.br.customer_customer_has_neither_cnpj_nor', { customer: buyer.name });
    }
    const buyerTag = buyerDocument.code;
    dest.ele(buyerTag, {}, buyerDocument.taxId);
    dest.ele('xNome', {}, buyer.name);
    const destAddress = dest.ele('enderDest');
    destAddress.ele('xLgr', {}, buyer.address ?? '');
    destAddress.ele('xMun', {}, buyer.city ?? '');
    destAddress.ele('UF', {}, buyer.stateOrProvince ?? '');
    destAddress.ele('CEP', {}, (buyer.postalCode ?? '').replace(/\D/g, ''));
    // `1` contribuinte de ICMS, `9` não contribuinte. Whether a buyer is a contributor is the
    // buyer's state registration, which nothing records yet, so a CNPJ is taken for one and its IE
    // is not sent: the buyer's fiscal data of its market is L-8b3, which states both.
    dest.ele('indIEDest', {}, buyerTag === 'CNPJ' ? '1' : '9');

    for (const [index, line] of (invoice.lineItems ?? []).entries()) {
      const det = inf.ele('det').att('nItem', String(index + 1));
      const prod = det.ele('prod');
      prod.ele('cProd', {}, line.fiscalCodes?.['cProd'] ?? String(index + 1));
      prod.ele('xProd', {}, line.description ?? '');
      // NCM classifies the merchandise and CFOP the operation. Both come from the product and the
      // operation; neither can be inferred from a description.
      prod.ele('NCM', {}, this.required(line, 'ncm'));
      prod.ele('CFOP', {}, this.required(line, 'cfop'));
      prod.ele('uCom', {}, line.fiscalCodes?.['uCom'] ?? 'UN');
      prod.ele('qCom', {}, Number(line.quantity).toFixed(4));
      prod.ele('vUnCom', {}, Number(line.price ?? 0).toFixed(10));
      prod.ele('vProd', {}, amount(line.lineSubtotal ?? 0));
      prod.ele('indTot', {}, '1');

      const imposto = det.ele('imposto');
      const icms = imposto.ele('ICMS').ele('ICMS00');
      icms.ele('orig', {}, line.fiscalCodes?.['origem'] ?? '0');
      icms.ele('CST', {}, line.fiscalCodes?.['cstIcms'] ?? '00');
      icms.ele('modBC', {}, '3');
      icms.ele('vBC', {}, amount(line.taxableBase ?? line.lineSubtotal ?? 0));
      icms.ele('pICMS', {}, (Number(line.taxRate ?? 0) * 100).toFixed(2));
      icms.ele('vICMS', {}, amount(line.taxAmount ?? 0));
    }

    const total = inf.ele('total').ele('ICMSTot');
    total.ele('vBC', {}, amount(invoice.taxedTotal ?? invoice.subtotal));
    total.ele('vICMS', {}, amount(invoice.tax ?? 0));
    total.ele('vProd', {}, amount(invoice.subtotal));
    total.ele('vDesc', {}, amount(invoice.discountTotal ?? 0));
    total.ele('vNF', {}, amount(invoice.total));

    // `9` sem frete: this product does not model freight, and declaring a modality it cannot
    // substantiate would misstate the operation.
    inf.ele('transp').ele('modFrete', {}, '9');

    return root.end({ pretty: false });
  }

  /** `1` interna, `2` interestadual, `3` exterior. Decided by the two states. */
  private destination(input: NfeBuildInput): string {
    const from = (input.organization.state ?? '').toUpperCase();
    const to = (input.buyer.stateOrProvince ?? '').toUpperCase();
    if (!to || from === to) return '1';
    return '2';
  }

  private documentNumber(invoiceNumber: string): string {
    const digits = invoiceNumber.replace(/\D/g, '');
    return (digits || '1').padStart(9, '0').slice(-9);
  }

  private required(
    line: { fiscalCodes?: Record<string, string> | null; description?: string },
    key: string,
  ): string {
    const value = line.fiscalCodes?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    throw new BadRequestError('einvoicing.br.line_line_has_no_key_set', {
      key: key.toUpperCase(),
      line: line.description ?? '',
    });
  }

  private assertIssuable(input: NfeBuildInput): void {
    if ((input.organization.taxId ?? '').replace(/\D/g, '').length !== 14) {
      throw new BadRequestError('einvoicing.br.organization_has_no_valid_cnpj_nf');
    }
    if (!input.buyer.identity) {
      throw new BadRequestError('einvoicing.br.customer_customer_has_neither_cnpj_nor', {
        customer: input.buyer.name,
      });
    }
    if (!input.stateCode?.trim() || !input.municipalityCode?.trim()) {
      throw new BadRequestError('einvoicing.br.ibge_codes_issuing_state_municipality_missing');
    }
  }

  private iso(value: Date | string): string {
    return (typeof value === 'string' ? value : value.toISOString()).slice(0, 10);
  }

  /** `AAAA-MM-DDThh:mm:ss-03:00` — SEFAZ requires the offset. */
  private timestamp(value: Date | string): string {
    const iso = typeof value === 'string' ? value : value.toISOString();
    const time = iso.length > 10 ? iso.slice(11, 19) : '12:00:00';
    return `${iso.slice(0, 10)}T${time}-03:00`;
  }
}

const NFE_NS = 'http://www.portalfiscal.inf.br/nfe';

/**
 * What the NF-e is for, in the product's own terms.
 *
 * Brazil has no separate credit or debit note: the same model `55` carries a sale, a return of what
 * was sold and a complement of its value, told apart by `finNFe` and by the NF-e each refers to.
 */
function purposeOf(invoice: Invoice): 'INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE' {
  if (invoice.type === InvoiceType.CREDIT_NOTE) return 'CREDIT_NOTE';
  if (invoice.type === InvoiceType.DEBIT_NOTE) return 'DEBIT_NOTE';
  return 'INVOICE';
}

/** `finNFe`: 1 normal, 2 complementar, 4 devolução. */
const PURPOSE_CODE: Readonly<Record<'INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE', string>> = {
  INVOICE: '1',
  CREDIT_NOTE: '4',
  DEBIT_NOTE: '2',
};

/** `natOp`: the nature of the operation, which the SEFAZ prints and a person reads. */
const NATURE: Readonly<Record<'INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE', string>> = {
  INVOICE: 'Venda de mercadoria',
  CREDIT_NOTE: 'Devolucao de venda',
  DEBIT_NOTE: 'Complemento de valor',
};
