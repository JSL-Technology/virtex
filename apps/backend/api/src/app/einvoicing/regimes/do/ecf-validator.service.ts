import { Injectable } from '@nestjs/common';
import { EcfBuildContext, EcfDeclaredAmounts, EcfItemInput } from './ecf-xml-builder.service';
import { roundAmount, toCents } from '../../../common/money';
import { DGII_TERRITORIAL_CODE_SET } from './dgii-catalogues';
import { knownMarket, validateTaxId } from '../../../markets';
import { FiscalDocumentRefusedError } from '../fiscal-regime.types';

export interface EcfValidationIssue {
  /** The element or rule the document fails. Always the DGII's own element name, never translated. */
  field: string;
  /**
   * A catalogue key, not a sentence.
   *
   * A rejected comprobante is read by whoever is trying to issue it, and an accounting department
   * in São Paulo running a Dominican subsidiary reads Portuguese. The DGII's element names stay as
   * the authority publishes them — `RNCComprador` is an identifier, not vocabulary — and the
   * explanation around them follows the reader.
   */
  messageKey: string;
  /** Interpolation values. Data — an amount, a code, a line number — never prose. */
  params?: Record<string, unknown>;
}

/**
 * The DGII's rules or its XSD refuse the e-CF: a `FiscalDocumentRefusedError` like every regime's,
 * so the outbox and issuance treat it as a fault in the document, never as a failure to retry.
 */
export class EcfValidationError extends FiscalDocumentRefusedError {
  constructor(public override readonly issues: EcfValidationIssue[]) {
    // The `Error` message is for the log and the stack trace, so it stays machine-readable and
    // untranslated. What the tenant sees is built from `issues` by the caller, in their language.
    super(issues, `e-CF rejected by pre-flight validation: ${issues.map((i) => `${i.field} (${i.messageKey})`).join('; ')}`);
    this.name = 'EcfValidationError';
  }
}

/**
 * Checks a document against the DGII's e-CF rules BEFORE it is signed and transmitted.
 *
 * ## Why a validator, and why this one
 *
 * There was none. Every comprobante went to the DGII unchecked, so the first time a tenant learned
 * that its address was missing, or that a credit-fiscal invoice had no buyer RNC, was when the
 * document came back rejected — with the e-NCF already consumed and a customer waiting.
 *
 * This is the business-rule half of the check, expressed so a failure names the field and says
 * what to do about it: which data is mandatory for which document type, which identifiers must be
 * well-formed, which totals must agree. The structural half is the DGII's own XSD, which
 * `DgiiSchemaValidatorService` applies to the built document right after this (audit 2026-12-10,
 * C-01: this class used to be the only check, and its idea of the format was not the schema's —
 * it demanded two-digit provinces the schema forbids, and an expiry date the 32 and 34 must not
 * carry).
 */
/**
 * The pre-printed type an e-CF of each type replaces, by its two-digit e-CF type: the Dominican
 * market's own table read backwards (`MarketContingencyPolicy.electronicEquivalent`). «El tipo de
 * e-CF emitido deberá corresponder al tipo equivalente del comprobante no electrónico que se
 * reemplaza» (Informe Técnico e-CF, §19.2.3).
 */
const PAPER_EQUIVALENT_OF: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(knownMarket('DO')?.documents.contingency?.electronicEquivalent ?? {}).map(([paper, electronic]) => [
    electronic.slice(1),
    paper,
  ]),
);

@Injectable()
export class EcfValidatorService {
  /** Document types that must carry the buyer's RNC and legal name (*Formato e-CF*, fields 38 and 40). */
  private static readonly REQUIRES_BUYER_TAX_ID = new Set(['31', '41', '44', '45']);
  /** The only types whose schema has no `FechaVencimientoSecuencia`. */
  private static readonly NO_SEQUENCE_EXPIRY = new Set(['32', '34']);
  /** Consumo: the buyer's RNC becomes mandatory above this amount. */
  private static readonly CONSUMO_BUYER_THRESHOLD = 250_000;
  /**
   * The types whose schema has `IdentificadorExtranjero` (XSD e-CF v1.0): a buyer with no Dominican
   * RNC or cédula can be named only on these. The 31, the 41 and the 45 identify their buyer by RNC
   * alone, and the 43 names none.
   */
  private static readonly FOREIGN_BUYER_TYPES = new Set(['32', '33', '34', '44', '46', '47']);
  /** `AlfNum20Type`, the schema's type for `IdentificadorExtranjero`. */
  private static readonly FOREIGN_ID_MAX_LENGTH = 20;

  /** Throws {@link EcfValidationError} when the document cannot be accepted. */
  assertValid(ctx: EcfBuildContext, declared: number | EcfDeclaredAmounts, itbisRatesInForce: readonly number[]): void {
    const issues = this.validate(ctx, declared, itbisRatesInForce);
    if (issues.length > 0) throw new EcfValidationError(issues);
  }

  /**
   * @param itbisRatesInForce The ITBIS rates in force on the document's date, as fractions, from
   *   `statutory_tax_rates` (audit 2026-11-07, SP-03). They were the literal `[0, 0.16, 0.18]`, so a
   *   rate change by law would have needed a release and would have rewritten the past.
   * @param declared What the comprobante declares (`EcfXmlBuilderService.declaredAmounts`), or
   *   only its `MontoTotal` in pesos. The payments are checked against the total in the currency
   *   they are stated in, which only the full amounts carry for a document in another currency.
   */
  validate(
    ctx: EcfBuildContext,
    declared: number | EcfDeclaredAmounts,
    itbisRatesInForce: readonly number[],
  ): EcfValidationIssue[] {
    const issues: EcfValidationIssue[] = [];
    const montoTotal = typeof declared === 'number' ? declared : declared.dop.montoTotal;

    // ── Identification ───────────────────────────────────────────────────────
    if (!/^E\d{12}$/.test(ctx.eNCF)) {
      issues.push({
        field: 'eNCF',
        messageKey: 'einvoicing.do.value_not_ncf_format_12_digits',
        params: { value: ctx.eNCF },
      });
    }
    if (!/^\d{2}$/.test(ctx.tipoECF)) {
      issues.push({ field: 'TipoeCF', messageKey: 'einvoicing.do.document_type_must_two_digits' });
    }
    if (ctx.eNCF.substring(1, 3) !== ctx.tipoECF) {
      issues.push({
        field: 'eNCF',
        messageKey: 'einvoicing.do.encf_type_mismatch',
        params: { declared: ctx.tipoECF, encoded: ctx.eNCF.substring(1, 3) },
      });
    }
    if (!ctx.fechaVencimientoSecuencia && !EcfValidatorService.NO_SEQUENCE_EXPIRY.has(ctx.tipoECF)) {
      issues.push({
        field: 'FechaVencimientoSecuencia',
        messageKey: 'einvoicing.do.range_authorization_has_no_expiry_date',
      });
    }

    // ── Dates ────────────────────────────────────────────────────────────────
    if (!this.isDgiiDate(ctx.fechaEmision)) {
      issues.push({ field: 'FechaEmision', messageKey: 'einvoicing.do.date_must_dd_mm_yyyy_format' });
    }
    if (ctx.fechaVencimientoSecuencia && !this.isDgiiDate(ctx.fechaVencimientoSecuencia)) {
      issues.push({
        field: 'FechaVencimientoSecuencia',
        messageKey: 'einvoicing.do.date_must_dd_mm_yyyy_format',
      });
    }
    // The signing time is printed for the buyer: stated by whoever signs, never left to a default (R-21).
    if (!ctx.fechaHoraFirma) {
      issues.push({ field: 'FechaHoraFirma', messageKey: 'einvoicing.do.signing_time_required' });
    } else if (!/^\d{2}-\d{2}-\d{4} \d{2}:\d{2}:\d{2}$/.test(ctx.fechaHoraFirma)) {
      issues.push({
        field: 'FechaHoraFirma',
        messageKey: 'einvoicing.do.must_dd_mm_yyyy_hh_mm',
      });
    }

    // ── Issuer ───────────────────────────────────────────────────────────────
    if (!this.isDominicanTaxId(ctx.emisor.rnc)) {
      issues.push({
        field: 'RNCEmisor',
        messageKey: 'einvoicing.do.issuer_rnc_must_have_11_digits',
      });
    }
    if (!ctx.emisor.razonSocial?.trim()) {
      issues.push({ field: 'RazonSocialEmisor', messageKey: 'einvoicing.do.issuer_legal_name_required' });
    }
    if (!ctx.emisor.direccion?.trim()) {
      issues.push({
        field: 'DireccionEmisor',
        messageKey: 'einvoicing.do.issuer_registered_address_required_fill_under',
      });
    }
    // Six-digit codes of the schema's own enumeration: `PP0000` for a province, `PPMM00` or
    // `PPMMDD` for a municipality or distrito municipal.
    if (ctx.emisor.provincia && !(DGII_TERRITORIAL_CODE_SET.has(ctx.emisor.provincia) && ctx.emisor.provincia.endsWith('0000'))) {
      issues.push({
        field: 'Provincia',
        messageKey: 'einvoicing.do.province_code_not_in_dgii_catalogue',
        params: { value: ctx.emisor.provincia },
      });
    }
    if (ctx.emisor.municipio && !(DGII_TERRITORIAL_CODE_SET.has(ctx.emisor.municipio) && !ctx.emisor.municipio.endsWith('0000'))) {
      issues.push({
        field: 'Municipio',
        messageKey: 'einvoicing.do.municipality_code_not_in_dgii_catalogue',
        params: { value: ctx.emisor.municipio },
      });
    }
    // A municipality is a place within a province: one declared without its province, or within
    // another, describes no address. The company chose it within its province, and a later change of
    // province re-checks it; this is the last check before the document is signed.
    else if (ctx.emisor.municipio && ctx.emisor.municipio.slice(0, 2) !== ctx.emisor.provincia?.slice(0, 2)) {
      issues.push({
        field: 'Municipio',
        messageKey: 'einvoicing.do.municipality_outside_province',
        params: { value: ctx.emisor.municipio },
      });
    }

    // ── Buyer ────────────────────────────────────────────────────────────────
    const buyerTaxId = ctx.comprador?.rnc ?? '';
    // A buyer without a Dominican RNC or cédula, identified as the schema lets a foreigner be
    // (Formato e-CF v1.0, notas 5, 7 y 8; QA-04). It identifies them only on a type whose schema has
    // the element: on a 31 the builder had to drop it, and the comprobante left with no buyer.
    const foreignId = buyerTaxId ? '' : (ctx.comprador?.identificadorExtranjero?.trim() ?? '');
    const foreignAllowed = EcfValidatorService.FOREIGN_BUYER_TYPES.has(ctx.tipoECF);
    if (foreignId && !foreignAllowed) {
      issues.push({
        field: 'IdentificadorExtranjero',
        messageKey: 'einvoicing.do.foreign_buyer_not_on_type',
        params: { type: ctx.tipoECF },
      });
    } else if (foreignId && Array.from(foreignId).length > EcfValidatorService.FOREIGN_ID_MAX_LENGTH) {
      // Never cut: a shortened identifier names somebody else.
      issues.push({
        field: 'IdentificadorExtranjero',
        messageKey: 'einvoicing.do.foreign_buyer_id_too_long',
        params: { length: Array.from(foreignId).length, max: EcfValidatorService.FOREIGN_ID_MAX_LENGTH },
      });
    }
    const buyerIdentified = !!buyerTaxId || (!!foreignId && foreignAllowed);
    // A note names the buyer of the sale it corrects, unless that was a consumo that had none to
    // name: one below RD$250,000, or a pre-printed one (Formato e-CF v1.0, campos 38 y 40).
    const corrected = ctx.corrige?.numero ?? ctx.modifica?.eNCFModificado ?? '';
    const anonymousSale =
      corrected.startsWith('B02') ||
      (corrected.startsWith('E32') && (ctx.corrige?.montoTotal ?? 0) < EcfValidatorService.CONSUMO_BUYER_THRESHOLD);
    const noteNeedsBuyer = ['33', '34'].includes(ctx.tipoECF) && !anonymousSale;
    if (EcfValidatorService.REQUIRES_BUYER_TAX_ID.has(ctx.tipoECF) || noteNeedsBuyer) {
      if (!buyerIdentified) {
        // Already said, in the words that name the cause, where a foreign identifier is the reason.
        if (!(foreignId && !foreignAllowed)) {
          issues.push({
            field: 'RNCComprador',
            messageKey: 'einvoicing.do.buyer_tax_id_required_for_type',
            params: { type: ctx.tipoECF },
          });
        }
      } else if (buyerTaxId && !this.isDominicanTaxId(buyerTaxId)) {
        issues.push({
          field: 'RNCComprador',
          messageKey: 'einvoicing.do.buyer_rnc_national_id_must_have',
        });
      }
      if (!ctx.comprador?.razonSocial?.trim()) {
        issues.push({
          field: 'RazonSocialComprador',
          messageKey: 'einvoicing.do.buyer_legal_name_required_for_type',
          params: { type: ctx.tipoECF },
        });
      }
    }
    // Consumo above the threshold must identify the buyer — a DGII rule that is easy to breach
    // silently, because the same screen issues both amounts.
    if (
      ctx.tipoECF === '32' &&
      montoTotal >= EcfValidatorService.CONSUMO_BUYER_THRESHOLD &&
      // A foreign buyer is identified by `IdentificadorExtranjero` on a 32 too (nota 7).
      !buyerIdentified
    ) {
      issues.push({
        field: 'RNCComprador',
        messageKey: 'einvoicing.do.consumo_above_threshold_requires_buyer',
        // Amounts travel as numbers with their currency, so the catalogue's `money` formatting
        // renders them in the reader's locale rather than in `es-DO` for everybody.
        params: {
          amount: montoTotal,
          threshold: EcfValidatorService.CONSUMO_BUYER_THRESHOLD,
          currency: 'DOP',
        },
      });
    }
    // An export names its buyer. The e-CF's own rule is conditional (an RNC for a free zone's
    // transfer to a resident, a foreign identifier for one to a non-resident, notas 6 y 9), but the
    // 607 refuses a sale with an empty field 1, so a 46 issued without one could never be filed.
    if (ctx.tipoECF === '46' && !buyerIdentified) {
      issues.push({
        field: 'IdentificadorExtranjero',
        messageKey: 'einvoicing.do.export_document_requires_foreign_buyer_identified',
      });
    }

    // ── Payment ──────────────────────────────────────────────────────────────
    if (!['1', '2', '3'].includes(ctx.tipoPago)) {
      issues.push({ field: 'TipoPago', messageKey: 'einvoicing.do.payment_type_must_cash_credit' });
    }
    // «Las facturas por entrega gratuita (código 3), no son válidas para crédito fiscal» (Formato
    // e-CF v1.0): a 31 never carries it, and a delivery nobody pays declares no form of payment.
    if (ctx.tipoPago === '3' && ctx.tipoECF === '31') {
      issues.push({ field: 'TipoPago', messageKey: 'einvoicing.do.gratuitous_not_fiscal_credit' });
    }
    if (ctx.tipoPago === '3' && ctx.formasPago && ctx.formasPago.length > 0) {
      issues.push({ field: 'TablaFormasPago', messageKey: 'einvoicing.do.gratuitous_declares_no_payment' });
    }
    if (ctx.tipoPago === '1' && (!ctx.formasPago || ctx.formasPago.length === 0)) {
      issues.push({
        field: 'TablaFormasPago',
        messageKey: 'einvoicing.do.cash_sale_must_declare_least_one',
      });
    }
    if (ctx.formasPago) {
      // Payments are stated in the document's currency, so they are compared with the total in
      // that currency. The peso total of a foreign-currency comprobante is the sum of its lines
      // converted one by one (each rounded to the centavo, as the DGII recomputes them), not the
      // dollar total × the rate: over many lines the two part by more than any fixed tolerance,
      // and comparing them refused sound invoices (audit 2026-12-13, I-01). Only a caller that
      // knows nothing but the peso total falls back to converting the payments.
      const paid = ctx.formasPago.reduce((sum, p) => sum + p.monto, 0);
      const inDocumentCurrency = typeof declared !== 'number';
      const total = inDocumentCurrency ? declared.documentCurrency.montoTotal : montoTotal;
      const stated = round2(inDocumentCurrency ? paid : paid * (ctx.otraMoneda?.tipoCambio ?? 1));
      const currency = inDocumentCurrency ? (ctx.otraMoneda?.tipoMoneda ?? 'DOP') : 'DOP';
      // In the document's currency the payments are the sale's own figures (its total, or the till's
      // tenders net of change): they must match to the centavo. Only the conversion fallback, where
      // each converted payment rounds on its own, is allowed five.
      const toleranceCents = inDocumentCurrency ? 0 : 5;
      if (Math.abs(toCents(stated) - toCents(round2(total))) > toleranceCents) {
        issues.push({
          field: 'TablaFormasPago',
          messageKey: 'einvoicing.do.payments_do_not_match_total',
          params: { declared: stated, total, currency },
        });
      }
      for (const pago of ctx.formasPago) {
        if (!/^0?[1-8]$/.test(pago.forma)) {
          issues.push({
            field: 'FormaPago',
            messageKey: 'einvoicing.do.payment_method_code_unknown',
            params: { value: pago.forma },
          });
        }
      }
    }

    // ── Items ────────────────────────────────────────────────────────────────
    if (!ctx.items || ctx.items.length === 0) {
      issues.push({ field: 'DetallesItems', messageKey: 'einvoicing.do.document_must_have_least_one_line' });
    }
    ctx.items?.forEach((item, index) => {
      // The line number is a parameter, not a prefix: "línea 3: …" and "line 3: …" put the
      // number in the same place, but a language that does not would have no way to move it.
      const line = index + 1;
      if (!item.nombre?.trim()) {
        issues.push({ field: 'NombreItem', messageKey: 'einvoicing.do.item_name_required', params: { line } });
      }
      if (!(item.cantidad > 0)) {
        issues.push({
          field: 'CantidadItem',
          messageKey: 'einvoicing.do.item_quantity_must_be_positive',
          params: { line },
        });
      }
      if (!(item.precioUnitario >= 0)) {
        issues.push({
          field: 'PrecioUnitarioItem',
          messageKey: 'einvoicing.do.item_price_must_not_be_negative',
          params: { line },
        });
      }
      if (!['1', '2'].includes(item.indicadorBienoServicio)) {
        issues.push({
          field: 'IndicadorBienoServicio',
          messageKey: 'einvoicing.do.item_must_declare_good_or_service',
          params: { line },
        });
      }
      for (const tax of item.impuestosAdicionales ?? []) {
        const code = Number(tax.tipo);
        if (!/^\d{3}$/.test(tax.tipo) || code < 1 || code > 39) {
          issues.push({
            field: 'TipoImpuesto',
            messageKey: 'einvoicing.do.additional_tax_code_unknown',
            params: { line, value: tax.tipo },
          });
        }
      }
      issues.push(...exciseIssues(item, line));
      if (!itbisRatesInForce.some((rate) => Math.abs(rate - item.itbisTasa) < 1e-6)) {
        issues.push({
          field: 'IndicadorFacturacion',
          messageKey: 'einvoicing.do.item_tax_rate_not_in_force',
          params: { line, rate: item.itbisTasa },
        });
      }
    });

    // ── Notes ────────────────────────────────────────────────────────────────
    if (['33', '34'].includes(ctx.tipoECF)) {
      if (!ctx.modifica?.eNCFModificado) {
        issues.push({
          field: 'InformacionReferencia',
          messageKey: 'einvoicing.do.credit_debit_note_must_reference_document',
        });
      } else if (!/^[EB]\d{8,12}$/.test(ctx.modifica.eNCFModificado)) {
        issues.push({
          field: 'NCFModificado',
          messageKey: 'einvoicing.do.value_not_ncf_format',
          params: { value: ctx.modifica.eNCFModificado },
        });
      }
      if (ctx.modifica && !/^[1-5]$/.test(ctx.modifica.codigoModificacion)) {
        issues.push({
          field: 'CodigoModificacion',
          messageKey: 'einvoicing.do.modification_code_must_between',
        });
      }
    }

    // ── Replacement of a paper NCF issued in contingency (Decreto 587-24, art. 41) ──
    // CodigoModificacion 4 says this e-CF replaces a pre-printed NCF: it must cite one, of the type
    // equivalent to its own (B01 by E31, B04 by E34…), with the date it was issued on. On any other
    // document but a note, a reference can only be that.
    const replacing = ctx.modifica?.codigoModificacion === '4';
    if (ctx.modifica && !['33', '34'].includes(ctx.tipoECF) && !replacing) {
      issues.push({ field: 'CodigoModificacion', messageKey: 'einvoicing.do.reference_on_invoice_must_be_replacement' });
    }
    if (replacing) {
      const replaced = ctx.modifica?.eNCFModificado ?? '';
      const equivalent = PAPER_EQUIVALENT_OF[ctx.tipoECF];
      if (!/^B\d{10}$/.test(replaced) || !equivalent || replaced.slice(0, 3) !== equivalent) {
        issues.push({
          field: 'NCFModificado',
          messageKey: 'einvoicing.do.replacement_must_cite_equivalent_paper_ncf',
          params: { value: replaced, type: `E${ctx.tipoECF}`, expected: equivalent ?? '—' },
        });
      }
      if (!/^\d{2}-\d{2}-\d{4}$/.test(ctx.modifica?.fechaEmisionModificado ?? '')) {
        issues.push({ field: 'FechaNCFModificado', messageKey: 'einvoicing.do.replacement_needs_replaced_issue_date' });
      }
    }

    // ── Foreign currency ─────────────────────────────────────────────────────
    if (ctx.otraMoneda) {
      if (!/^[A-Z]{3}$/.test(ctx.otraMoneda.tipoMoneda)) {
        issues.push({ field: 'TipoMoneda', messageKey: 'einvoicing.do.currency_code_must_iso_4217' });
      }
      if (!(ctx.otraMoneda.tipoCambio > 0)) {
        issues.push({ field: 'TipoCambio', messageKey: 'einvoicing.do.exchange_rate_must_greater_than_zero' });
      }
    }

    if (!(montoTotal > 0)) {
      issues.push({ field: 'MontoTotal', messageKey: 'einvoicing.do.document_total_must_greater_than_zero' });
    }

    return issues;
  }

  private isDgiiDate(value: string): boolean {
    if (!/^\d{2}-\d{2}-\d{4}$/.test(value)) return false;
    const [day, month, year] = value.split('-').map(Number);
    if (month < 1 || month > 12 || day < 1) return false;
    return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
  }

  /**
   * An RNC (9 digits, weighted mod-11) or a cédula (11 digits, Luhn) WITH its check digit
   * (audit 2026-12-12, N-07). Length alone let a mistyped identifier reach the DGII, which rejects
   * the comprobante — and a rejected e-CF costs a reissue. The arithmetic is the market's own
   * (`markets/do/identity.ts`), the same one that admits the identifier when it is first stored.
   */
  private isDominicanTaxId(value: string): boolean {
    const digits = (value ?? '').replace(/\D/g, '');
    return (digits.length === 9 || digits.length === 11) && validateTaxId('DO', digits);
  }
}

function round2(value: number): number {
  return roundAmount(value);
}

/** Table I's fixed rates, in percent, for the codes whose rate is the format's own. */
const FIXED_ADDITIONAL_RATES: Readonly<Record<string, number>> = { '001': 10, '002': 2, '003': 16, '004': 10, '005': 17 };
/** Table IV: `18` granel. */
const BULK_UNIT = '18';

/**
 * Formato e-CF, fields 104–109 and item fields 13–18: what an item bearing ISC must state for the
 * DGII to recompute it, and the combinations it rejects. Checked here so a document the DGII would
 * reject is refused before it is signed, with the reason, rather than after.
 */
function exciseIssues(item: EcfItemInput, line: number): EcfValidationIssue[] {
  const issues: EcfValidationIssue[] = [];
  const taxes = item.impuestosAdicionales ?? [];
  if (taxes.length === 0) return issues;
  const codes = taxes.map((tax) => Number(tax.tipo));
  const bulk = item.unidadMedida === BULK_UNIT;
  const ref = item.referencia;
  const push = (field: string, messageKey: string, params: Record<string, string | number> = {}) =>
    issues.push({ field, messageKey, params: { line, ...params } });

  for (const tax of taxes) {
    const fixed = FIXED_ADDITIONAL_RATES[tax.tipo];
    const code = Number(tax.tipo);
    const expected = fixed ?? (code >= 23 && code <= 35 ? 10 : code >= 36 && code <= 39 ? 20 : null);
    if (expected !== null && Math.abs(tax.tasa - expected) > 1e-6) {
      push('TasaImpuestoAdicional', 'einvoicing.do.additional_tax_rate_mismatch', { code: tax.tipo, rate: tax.tasa, expected });
    }
    if (code >= 6 && code <= 22 && !(tax.tasa > 0)) {
      push('TasaImpuestoAdicional', 'einvoicing.do.specific_excise_rate_required', { code: tax.tipo });
    }
    if (code >= 6 && code <= 22 && bulk) {
      push('MontoImpuestoSelectivoConsumoEspecifico', 'einvoicing.do.specific_excise_not_in_bulk', { code: tax.tipo });
    }
  }
  const adValorem = codes.filter((code) => code >= 23 && code <= 39);
  for (const code of adValorem) {
    if (!bulk && !codes.includes(code - 17)) {
      push('MontoImpuestoSelectivoConsumoEspecifico', 'einvoicing.do.ad_valorem_excise_needs_specific', {
        code: String(code).padStart(3, '0'),
      });
    }
    if (!bulk && !(ref?.precioUnitarioReferencia && ref.precioUnitarioReferencia > 0)) {
      push('PrecioUnitarioReferencia', 'einvoicing.do.excise_item_field_required', { field: 'PrecioUnitarioReferencia' });
    }
  }
  if (codes.some((code) => code >= 6 && code <= 22) && !(ref && ref.cantidadReferencia > 0)) {
    push('CantidadReferencia', 'einvoicing.do.excise_item_field_required', { field: 'CantidadReferencia' });
  }
  if (codes.some((code) => code >= 6 && code <= 18)) {
    if (!(ref?.gradosAlcohol && ref.gradosAlcohol > 0)) push('GradosAlcohol', 'einvoicing.do.excise_item_field_required', { field: 'GradosAlcohol' });
    if (!(ref?.subcantidad && ref.subcantidad > 0)) push('Subcantidad', 'einvoicing.do.excise_item_field_required', { field: 'Subcantidad' });
  }
  return issues;
}
