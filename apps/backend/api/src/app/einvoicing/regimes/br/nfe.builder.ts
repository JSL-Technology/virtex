import * as xmlbuilder from 'xmlbuilder';
import { Invoice, InvoiceType } from '../../../invoices/entities/invoice.entity';
import { Organization } from '../../../organizations/entities/organization.entity';
import { multiplyAmount, roundToCurrency, sumAmounts } from '../../../common/money';
import { BadRequestError, InternalServerError } from '../../../i18n/localized.exception';
import { isoOffsetTimestamp } from '../../../shared/fiscal-clock';
import { nfeNumericCodeProblem } from './nfe-numeric-code';
import { fiscalConsecutive, issuedDocumentType } from '../fiscal-number';
import { ModifiedDocumentReference, requiredKey } from '../modified-document';
import { regimeBuyerDocument } from '../buyer-document';
import type { DocumentBuyer } from '../document-buyer';
import { buyerFiscalFieldProblems } from '../../../markets';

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
  /**
   * `cNF`: eight digits drawn for this document (`drawNfeNumericCode`), part of the key, by rule
   * B03-10. It was one code from the settings in every NF-e the company issued.
   */
  numericCode: string;
  /** `verProc`: the application that issues and its version, 1 to 20 characters (`IssuingApplication`). */
  issuingApplication: string;
  /** What the company declared to the Receita and to its state, as its fiscal profile holds it. */
  issuer: NfeIssuer;
}

/**
 * The issuer's `IE` and `CRT`, from the company's fiscal profile, checked by the market's own rule
 * for those fields (`markets/br/identity.ts`) before the document is built (L-8b3d).
 */
export interface NfeIssuer {
  /** `IE`: the state registration in digits, or `ISENTO` (`TIe`). */
  stateRegistration: string;
  /** `CRT`: `1` Simples Nacional, `2` excesso de sublimite, `3` regime normal, `4` MEI. */
  taxRegime: NfeTaxRegime;
}

export type NfeTaxRegime = '1' | '2' | '3' | '4';

/** A product's fiscal code by the element of the layout that states it, to name it when it is missing. */
const LINE_CODE_ELEMENTS: Readonly<Record<string, string>> = {
  ncm: 'NCM',
  cfop: 'CFOP',
  origem: 'orig',
  cstIcms: 'CST',
  csosn: 'CSOSN',
};

export class NfeBuilder {
  build(input: NfeBuildInput): { xml: string; accessKey: string } {
    this.assertIssuable(input);
    const accessKey = this.accessKey(input);
    return { xml: this.nfe(input, accessKey), accessKey };
  }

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

  /** `cUF(2) AAMM(4) CNPJ(14) mod(2) serie(3) nNF(9) tpEmis(1) cNF(8) cDV(1)`. */
  accessKey(input: NfeBuildInput): string {
    const { invoice, organization } = input;
    // The year and month of `dhEmi`, as `dhEmi` states them on the company's clock: the SEFAZ refuses
    // a key whose month is not the emission's (rejeição 561). It was the invoice's `issueDate`, read
    // apart from the moment the NF-e declares.
    const emitted = this.emission(input);

    const body = [
      input.stateCode.padStart(2, '0'),
      `${emitted.slice(2, 4)}${emitted.slice(5, 7)}`,
      (organization.taxId ?? '').replace(/\D/g, '').padStart(14, '0').slice(0, 14),
      // `55` NF-e. `65` is the consumer NFC-e, which is a different document with its own rules.
      '55',
      input.series.replace(/\D/g, '').padStart(3, '0').slice(0, 3),
      this.documentNumber(fiscalConsecutive(invoice)),
      // `1` emissão normal.
      '1',
      input.numericCode,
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
    ide.ele('dhEmi', {}, this.emission(input));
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

    ide.ele('tpImp', {}, '1');
    ide.ele('tpEmis', {}, '1');
    ide.ele('cDV', {}, accessKey.slice(-1));
    ide.ele('tpAmb', {}, input.environment);
    // `1` normal, `2` complementar, `4` devolução de mercadoria.
    ide.ele('finNFe', {}, PURPOSE_CODE[purposeOf(invoice)]);
    ide.ele('indFinal', {}, '1');
    ide.ele('indPres', {}, '1');
    ide.ele('procEmi', {}, '0');
    ide.ele('verProc', {}, input.issuingApplication);

    // ── The NF-e this one refers to ────────────────────────────────────────────────────────
    //
    // A devolução and a complementar are only intelligible beside the NF-e they correct, and the
    // SEFAZ reads that from `NFref/refNFe`: the 44-digit chave de acesso of the referenced
    // document. The builder wrote none (FAC-INV-05 / MP-10), so a return was authorised as an
    // operation of its own, referring to nothing.
    //
    // Its place in `ide` is after `verProc` (`leiauteNFe_v4.00.xsd`, `TNFe/infNFe/ide`). It was
    // written after `cMunFG`, where the schema refuses it (F-53a).
    if (purposeOf(invoice) !== 'INVOICE') {
      ide.ele('NFref').ele('refNFe', {}, requiredKey(this.requireModified(input)));
    }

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
    // Inscrição estadual and the Código de Regime Tributário, as the company declared them (L-8b3d).
    // The IE was written empty when the profile had none, and the CRT read from a key the market
    // never asks (`crt`) and defaulted to `3`: every company of the Simples Nacional was declared
    // one of the regime normal.
    emit.ele('IE', {}, input.issuer.stateRegistration);
    emit.ele('CRT', {}, input.issuer.taxRegime);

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
    // `indIEDest` and `IE`: the buyer's standing before the ICMS and its state registration, as it
    // answered the market's buyer fields and the document froze them (L-8b3d). A CNPJ was taken for
    // a contribuinte and a CPF for a não contribuinte, and no IE was ever sent.
    const recipient = this.recipientStanding(buyer);
    dest.ele('indIEDest', {}, recipient.indicator);
    if (recipient.stateRegistration) dest.ele('IE', {}, recipient.stateRegistration);

    const taxedBase: number[] = [];
    const taxedAmount: number[] = [];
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

      const icms = this.icmsOf(line, input.issuer.taxRegime);
      const group = det.ele('imposto').ele('ICMS').ele(icms.group);
      // The merchandise's origin (MOC N11, `0` nacional … `8` importação com conteúdo superior a 70%):
      // the product's fact, required rather than supplied as `0`, which declared every import national.
      group.ele('orig', {}, this.required(line, 'origem'));
      group.ele(icms.codeElement, {}, icms.code);
      if (icms.taxed) {
        group.ele('modBC', {}, '3');
        group.ele('vBC', {}, amount(icms.taxed.base));
        group.ele('pICMS', {}, multiplyAmount(Number(line.taxRate ?? 0), 100, 2).toFixed(2));
        group.ele('vICMS', {}, amount(icms.taxed.amount));
        taxedBase.push(icms.taxed.base);
        taxedAmount.push(icms.taxed.amount);
      }
    }

    // The ICMS totals are the sums of the groups that state ICMS, which the SEFAZ reconciles them
    // against (rejeição 531/532), not the invoice's tax, which need not be ICMS at all.
    const total = inf.ele('total').ele('ICMSTot');
    total.ele('vBC', {}, amount(sumAmounts(taxedBase)));
    total.ele('vICMS', {}, amount(sumAmounts(taxedAmount)));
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
      key: LINE_CODE_ELEMENTS[key] ?? key,
      line: line.description ?? '',
    });
  }

  /**
   * The ICMS group of a line, chosen by the issuer's regime and the line's code, and never supplied.
   *
   * A company of the Simples Nacional (`CRT` 1 or 4) states the situation as a `CSOSN`, in the
   * `ICMSSN*` groups; one of the regime normal (2 or 3) as a `CST`, in the `ICMS*` groups (MOC N).
   * Every line was written in `ICMS00` with `CST` `00` when the product stated none — so a line the
   * product declared exempt (`CST` 40) travelled in the group of full taxation, which the schema
   * refuses, and a Simples Nacional company stated a `CST` it cannot use (rejeição 590).
   *
   * The situations whose groups the product models are issued; any other is refused by name, with
   * the code the product declared, rather than written in a group that misstates it:
   * - regime normal: `00` tributada integralmente (`ICMS00`), `40`/`41`/`50` isenta, não tributada,
   *   suspensão (`ICMS40`), `60` cobrado anteriormente por ST (`ICMS60`);
   * - Simples Nacional: `102`/`103`/`300`/`400` (`ICMSSN102`), `500` cobrado anteriormente por ST
   *   (`ICMSSN500`).
   */
  private icmsOf(
    line: { fiscalCodes?: Record<string, string> | null; description?: string; taxableBase?: number | null; lineSubtotal?: number | null; taxAmount?: number | null },
    regime: NfeTaxRegime,
  ): { group: string; codeElement: 'CST' | 'CSOSN'; code: string; taxed?: { base: number; amount: number } } {
    if (regime === '1' || regime === '4') {
      const code = this.required(line, 'csosn');
      if (['102', '103', '300', '400'].includes(code)) return { group: 'ICMSSN102', codeElement: 'CSOSN', code };
      if (code === '500') return { group: 'ICMSSN500', codeElement: 'CSOSN', code };
      throw new BadRequestError('einvoicing.br.icms_situation_not_supported', { line: line.description ?? '', code: `CSOSN ${code}` });
    }
    const code = this.required(line, 'cstIcms');
    if (code === '00') {
      return {
        group: 'ICMS00',
        codeElement: 'CST',
        code,
        taxed: { base: Number(line.taxableBase ?? line.lineSubtotal ?? 0), amount: Number(line.taxAmount ?? 0) },
      };
    }
    if (['40', '41', '50'].includes(code)) return { group: 'ICMS40', codeElement: 'CST', code };
    if (code === '60') return { group: 'ICMS60', codeElement: 'CST', code };
    throw new BadRequestError('einvoicing.br.icms_situation_not_supported', { line: line.description ?? '', code: `CST ${code}` });
  }

  /**
   * `indIEDest` and `IE` of the recipient, as its buyer fields hold them, checked by the rule the
   * numbering applied: a buyer that has not answered, or answered what the market refuses, is
   * refused here naming the field — never sent with a standing supplied for it. The IE is written in
   * digits (`TIeDestNaoIsento`), and only where the standing admits one.
   */
  private recipientStanding(buyer: DocumentBuyer): { indicator: string; stateRegistration: string | null } {
    const [problem] = buyerFiscalFieldProblems('BR', { kind: buyer.kind, taxId: buyer.identity?.taxId }, buyer.fiscalProfile);
    if (problem) {
      throw new BadRequestError(problem.reason === 'required' ? 'invoices.buyer_fiscal_field_missing' : 'invoices.buyer_fiscal_field_invalid', {
        field: problem.label,
        authority: 'SEFAZ',
      });
    }
    const indicator = buyer.fiscalProfile['indicadorIE'];
    const stateRegistration = (buyer.fiscalProfile['inscricaoEstadual'] ?? '').replace(/\D/g, '');
    return { indicator, stateRegistration: stateRegistration || null };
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
    // The code is drawn by the rule (`drawNfeNumericCode`); one that breaks it is a fault of this
    // product, refused here rather than by the SEFAZ (rejeição 897).
    const number = Number(fiscalConsecutive(input.invoice));
    const problem = nfeNumericCodeProblem(input.numericCode, number);
    if (problem) {
      throw new InternalServerError('einvoicing.br.numeric_code_refused', { code: input.numericCode, rule: problem });
    }
    // `verProc` is `TString` of 1 to 20 characters: what does not fit is not a version the NF-e can state.
    if (!/^\S(.{0,18}\S)?$/.test(input.issuingApplication)) {
      throw new InternalServerError('einvoicing.br.issuing_application_not_stated', { application: input.issuingApplication });
    }
  }

  /**
   * `dhEmi`: the moment the document was issued (`issuedAt`), on the company's clock, with the
   * offset that clock had then (`TDateTimeUTC`).
   *
   * It was the issue DATE at `12:00:00`, or the UTC time of day, labelled `-03:00` whatever the
   * company's zone: a moment nobody issued at, three hours off in the evening, and an hour off in
   * Manaus all day. The SEFAZ refuses an NF-e dated more than five minutes after it receives it
   * (B09-10, rejeição 703).
   */
  private emission(input: NfeBuildInput): string {
    const { invoice, organization } = input;
    if (!invoice.issuedAt) {
      throw new InternalServerError('einvoicing.document_has_no_issue_moment', { document: invoice.invoiceNumber ?? '' });
    }
    return isoOffsetTimestamp(organization.timezone, new Date(invoice.issuedAt));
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
