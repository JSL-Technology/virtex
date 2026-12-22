import type { MarketReturnFiling, MarketReturnResult, ReturnDataset, ReturnPurchaseRecord } from '../../contracts';
import { compactDate, dgiiAmount, fileName, fileOf } from './formats';
import { DGII_609_COUNTRY_CODES } from './dgii-609-countries';
import { simplifiedRegimeDispensation } from './simplified-regime-dispensation';

/**
 * 609 — Pagos al exterior (Norma General 07-2018).
 *
 * Payments to suppliers established outside the Dominican Republic, with the income tax withheld
 * at source. The layout is the DGII's own «Herramienta de Envío Formato 609» (v2018.5.0, in
 * `docs/fiscal/do-republica-dominicana/10-formatos-envio/core/`): its «Generar Archivo» macro writes
 * a header `609|RNC|AAAAMM|records` and thirteen pipe-delimited fields per payment:
 *
 *  1. Nombre o razón social — at most 50 letters, digits and spaces
 *  2. Tipo de ID tributaria — 1 persona física, 2 persona jurídica
 *  3. ID tributaria — passport or foreign tax number, at most 50 letters, digits and spaces
 *  4. País de destino — the DGII's three-digit code (ISO 3166-1 numeric)
 *  5. Tipo de servicio adquirido — 1..8, the first digit of field 6
 *  6. Detalle del servicio adquirido — 11..84
 *  7. Parte relacionada — 1 sí, 0 no
 *  8. Número de documento — «el número del documento (contrato, factura, pagaré o recibo) que
 *     sustenta el pago» (instructivo, step 8): the supplier's own document, else the comprobante
 *     the company issued for the payment (B17/E47); at most 30 letters and digits
 *  9. Fecha de documento — AAAAMMDD
 * 10. Monto facturado — greater than zero
 * 11. Fecha de retención ISR — AAAAMMDD, in the reported month; required when 12 is above zero
 * 12. Renta presunta — the base of the withholding (art. 305 of the Código Tributario)
 * 13. ISR retenido
 *
 * The first implementation wrote five fields (name, an ISR retention type of the 606, date, amount,
 * tax) that the DGII tool cannot read: audit 2026-12-10.
 *
 * The presumed income is the amount billed: art. 305 withholds on the whole payment abroad, at 27 %
 * in general or 15 % on software licences, online advertising and data storage (art. 305-2, added by
 * Ley 30-26). The rate itself is the one entered on the bill; this file reports what was withheld.
 */
export const foreign609: MarketReturnFiling = {
  code: '609',
  labelKey: 'returns.do.609',
  periodicity: 'MONTHLY',
  mediaType: 'text/plain; charset=utf-8',
  extension: 'txt',
  tracked: true,
  dispensation: (facts) => simplifiedRegimeDispensation('609', facts),
  async build(dataset: ReturnDataset): Promise<MarketReturnResult> {
    const documents = (await dataset.foreignPurchases()).filter((document) => document.kind === 'bill');
    const month = `${dataset.period.year}${String(dataset.period.month).padStart(2, '0')}`;

    // Every field is mandatory in the DGII's tool, which rejects the whole file over one empty
    // cell. The payments to complete are named instead of guessing what was paid for.
    const incomplete = documents.filter((document) => missingOf(document).length > 0);
    if (incomplete.length > 0) {
      return {
        refusal: {
          messageKey: 'compliance.report_609_payment_incomplete',
          params: {
            count: incomplete.length,
            bills: incomplete
              .slice(0, 10)
              .map((d) => `${d.fiscalNumber ?? d.reference} (${d.supplierName ?? '—'}: ${missingOf(d).join(', ')})`)
              .join('; '),
          },
        },
      };
    }

    return fileOf('609', dataset.filer.taxId, dataset.period, documents.map((document) => record609(document, month)));
  },
  fileName: (period, context) => fileName('609', period, context?.filer.taxId),
};

/**
 * What the DGII's tool would reject on this payment, by the field number it reports. Empty when the
 * line can be written.
 */
function missingOf(document: ReturnPurchaseRecord): string[] {
  const missing: string[] = [];
  if (!plainName(document.supplierName ?? '')) missing.push('1');
  if (!payeeKindOf(document)) missing.push('2');
  if (!plainId(document.supplierTaxId ?? '', 50)) missing.push('3');
  if (!countryOf(document)) missing.push('4');
  if (!detailOf(document)) missing.push('6');
  if (!['0', '1'].includes(document.fiscalAttributes['foreignRelatedParty'] ?? '')) missing.push('7');
  if (!documentNumberOf(document)) missing.push('8');
  if (!(billedOf(document) > 0)) missing.push('10');
  return missing;
}

function record609(document: ReturnPurchaseRecord, month: string): string {
  const detail = detailOf(document) as string;
  const billed = billedOf(document);
  const withheld = document.incomeTaxWithheld;
  return [
    plainName(document.supplierName ?? ''),
    payeeKindOf(document),
    plainId(document.supplierTaxId ?? '', 50),
    countryOf(document),
    detail.charAt(0),
    detail,
    document.fiscalAttributes['foreignRelatedParty'],
    documentNumberOf(document),
    compactDate(document.date),
    // Amounts as the DGII's tool writes them (`formats.ts`, R-10). The three are required by its
    // validation (renta presunta and ISR retenido may be zero, never blank).
    dgiiAmount(billed),
    withheld > 0 ? retentionDate(document, month) : '',
    dgiiAmount(withheld > 0 ? billed : 0),
    dgiiAmount(withheld),
  ].join('|');
}

/**
 * The tool requires the retention date to fall in the reported month. The ISR is withheld when the
 * bill is paid; a payment recorded in the month dates it, otherwise the bill's own date does (the
 * product records the withholding on the bill, which is what puts it in this month's 609).
 */
function retentionDate(document: ReturnPurchaseRecord, month: string): string {
  const paid = document.paidOn ? compactDate(document.paidOn) : null;
  return paid && paid.startsWith(month) ? paid : compactDate(document.date);
}

/**
 * Field 8: the document that supports the payment. The supplier's own invoice, contract or receipt
 * is what the instructivo names, and the only one a supplier abroad issues; it was ignored, and
 * only the comprobante was read — so a payment recorded with the supplier's invoice and no B17 was
 * refused as incomplete (QA-22). The comprobante the company issued for the payment (B17, E47)
 * stands in when no supplier document was recorded.
 */
function documentNumberOf(document: ReturnPurchaseRecord): string {
  return plainId(document.supplierDocumentNumber ?? '', 30) || plainId(document.fiscalNumber ?? '', 30);
}

function billedOf(document: ReturnPurchaseRecord): number {
  return document.servicesAmount + document.goodsAmount || document.total;
}

function detailOf(document: ReturnPurchaseRecord): string | null {
  const detail = document.fiscalAttributes['foreignServiceDetail'] ?? '';
  return DETAIL_CODES.has(detail) ? detail : null;
}

/**
 * 1 persona física / 2 persona jurídica: as stated on the bill, or as the service detail itself says
 * where its name fixes it (fees, other services and real-estate rent are split by kind of payee).
 */
function payeeKindOf(document: ReturnPurchaseRecord): string | null {
  const stated = document.fiscalAttributes['foreignPayeeKind'];
  if (stated === '1' || stated === '2') return stated;
  const detail = detailOf(document);
  if (detail && INDIVIDUAL_DETAILS.has(detail)) return '1';
  if (detail && COMPANY_DETAILS.has(detail)) return '2';
  return null;
}

function countryOf(document: ReturnPurchaseRecord): string | null {
  return DGII_609_COUNTRY_CODES[(document.supplierCountry ?? '').toUpperCase()] ?? null;
}

/**
 * The tool admits only unaccented letters, digits and spaces in its text fields. Accents are
 * dropped. In a name, any other character becomes a space and the result is cut at 50; in an
 * identifier it is removed, and one too long is empty rather than cut, because a cut identifier
 * names someone else.
 */
function unaccented(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function plainName(value: string): string {
  return unaccented(value).replace(/[^A-Za-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50).trim();
}

function plainId(value: string, max: number): string {
  const cleaned = unaccented(value).replace(/[^A-Za-z0-9]+/g, '');
  return cleaned.length <= max ? cleaned : '';
}

const DETAIL_CODES = new Set([
  '11', '12', '21', '22', '23', '24', '31', '32', '33', '41', '42',
  '51', '52', '53', '54', '61', '62', '63', '64', '65', '71', '81', '82', '83', '84',
]);
const INDIVIDUAL_DETAILS = new Set(['22', '23', '31']);
const COMPANY_DETAILS = new Set(['21', '24', '32']);
