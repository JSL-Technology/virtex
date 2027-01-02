import type { MarketReturnFiling, MarketReturnResult, ReturnDataset, ReturnFiler, ReturnPeriod, ReturnPurchaseRecord } from '../../contracts';
import { dominicanIdentifierOf, isPersonalDominicanIdentifier, type DominicanIdentifier } from '../identity';
import { checkReceivedNcf } from '../purchases';
import { compactDate, DOMINICAN_IDENTIFICATION_TYPES, fileName, fileOf, filerIdentifierOf, dgiiAmount, optionalAmount } from './formats';
import { simplifiedRegimeDispensation } from './simplified-regime-dispensation';

/**
 * 606 — Compras de bienes y servicios.
 *
 * One record per supplier comprobante received in the period: the bills, and the credit notes the
 * supplier issued against them. A supplier's NCF B04 / e-CF 34 reduces the ITBIS the buyer may
 * deduct, so a 606 without it overstates the tax credit for the month; it is reported as its own
 * record, with the bill's NCF as «NCF modificado» and forma de pago `06`, which is how the DGII
 * pairs the two.
 *
 * Checked against the DGII's own tool («Formato de Envío 606», NG 07-2018 y 05-2019, versión 2025)
 * and its instructivo (julio 2025):
 *
 * * «ITBIS por adelantar» is ITBIS facturado minus ITBIS llevado al costo: the tool computes it so
 *   and the instructivo says it. The ITBIS subject to proportionality is not subtracted; the
 *   proportionality is applied afterwards, on the IT-1.
 * * A comprobante the buyer issues for itself where there is no Dominican supplier — gastos menores
 *   (B13 / E43) and pagos al exterior (B17 / E47) — carries the filer's own RNC.
 * * A comprobante de compras (B11 / E41) is issued to an informal supplier: a person, by cédula or by
 *   the RNC of a foreign person, which starts with 5.
 * * A withholding is reported with its payment date, and an ISR withholding with its type.
 * * The payment date cannot fall after the period. A bill paid later is reported now without it,
 *   and its withholding is reported in the month it was paid, on the bill's NCF and original date
 *   («remisión por segunda vez»); `PurchaseFiscalRecordsProvider` adds those bills to that month.
 */

/**
 * «Forma de pago» 06: the DGII reports a supplier's credit note on that column, whatever method
 * paid the bill it corrects. It is the 606's rule, so it lives with the 606.
 */
const CREDIT_NOTE_PAYMENT_FORM = '06';
/** «Forma de pago» 04: compra a crédito. */
const CREDIT_PURCHASE_PAYMENT_FORM = '04';

export const purchases606: MarketReturnFiling = {
  code: '606',
  labelKey: 'returns.do.606',
  periodicity: 'MONTHLY',
  mediaType: 'text/plain; charset=utf-8',
  extension: 'txt',
  tracked: true,
  dispensation: (facts) => simplifiedRegimeDispensation('606', facts),
  async build(dataset: ReturnDataset) {
    const documents = await dataset.purchases();

    // A purchase backed by an E41, E43 or E47 the DGII rejected has no comprobante to report: the
    // document is reissued, or the purchase voided, before the month is filed (QA-01). Left out of
    // the file without a word, the company would lose a deduction it can still have.
    const rejected = documents.filter((document) => document.withoutValidDocument);
    if (rejected.length > 0) {
      return refuse('compliance.report_606_own_document_rejected', { count: rejected.length, bills: name(rejected, (d) => `${d.fiscalNumber ?? d.reference} (${d.supplierName ?? '—'})`) });
    }

    const lines = documents.map((document) => line606(document, dataset.filer, dataset.period));

    // A comprobante the company issues where no Dominican supplier is there to name (B13, B17 and
    // their e-CF) names the company: without a valid number of its own, those lines cannot be filed.
    const unnamedFiler = lines.filter((line) => line.ncfType && FILER_NAMED.has(line.ncfType) && !line.identifier);
    if (unnamedFiler.length > 0) {
      return refuse('compliance.report_606_filer_tax_id_invalid', {
        taxId: dataset.filer.taxId || '—',
        count: unnamedFiler.length,
        bills: name(unnamedFiler.map((line) => line.document), (d) => d.fiscalNumber ?? d.reference),
      });
    }

    // Every line of the 606 identifies the supplier by RNC or cédula, and the DGII rejects the
    // whole file over one that does not (QA B-02: a bill without one was reported anyway). The file
    // is not produced; the documents to correct are named instead. Which document the number is
    // comes from the bill, as it froze its supplier (L-8c): a foreign number is none, whatever its
    // length.
    const unidentified = lines.filter((line) => !line.identifier);
    if (unidentified.length > 0) {
      return refuse('compliance.report_606_supplier_tax_id_missing', { count: unidentified.length, bills: name(unidentified.map((line) => line.document), (d) => `${d.fiscalNumber} (${d.supplierName ?? '—'})`) });
    }

    // A credit note modifies a comprobante; without the bill's NCF the record has nothing to point
    // at and the DGII rejects it.
    const unpaired = documents.filter((document) => document.kind === 'credit_note' && !document.modifiedFiscalNumber);
    if (unpaired.length > 0) {
      return refuse('compliance.report_606_credit_note_without_modified_ncf', { count: unpaired.length, notes: name(unpaired, (d) => `${d.reference} (${d.fiscalNumber})`) });
    }

    // Every line states what was bought. A purchase used to be filed as `06` (compras de
    // mercancías) when nobody had said what it was, because the column defaulted to it: the file
    // said something the taxpayer had never stated. The documents to classify are named instead
    // (`PATCH /accounts-payable/:id/fiscal-attributes`).
    const unclassified = documents.filter((document) => !document.fiscalAttributes['purchaseCategory']);
    if (unclassified.length > 0) {
      return refuse('compliance.report_606_purchase_not_classified', { count: unclassified.length, bills: name(unclassified, (d) => `${d.fiscalNumber ?? d.reference} (${d.supplierName ?? '—'})`), });
    }

    // What the DGII's tool rejects line by line, named with the 606's own field numbers.
    const incomplete = lines
      .map((line) => ({ line, fields: missingFields(line) }))
      .filter((entry) => entry.fields.length > 0);
    if (incomplete.length > 0) {
      return refuse('compliance.report_606_record_incomplete', {
        count: incomplete.length,
        bills: incomplete.slice(0, 10).map(({ line, fields }) => `${line.document.fiscalNumber ?? line.document.reference} (${fields.join(', ')})`).join('; '),
      });
    }

    return fileOf('606', dataset.filer.taxId, dataset.period, lines.map(record606));
  },
  fileName: (period, context) => fileName('606', period, context?.filer.taxId),
};

/** A document as the 606 will state it, before it is written. */
interface Line606 {
  readonly document: ReturnPurchaseRecord;
  readonly ncfType: string | null;
  /** Who the line names: the supplier, or the filer on the documents it issues itself. */
  readonly identifier: DominicanIdentifier | null;
  /** The payment date the line carries: none when it was paid after the period. */
  readonly paidOn: string | null;
  readonly taxWithheld: number;
  readonly incomeTaxWithheld: number;
}

/** NCF types the buyer issues where no Dominican supplier is there to name: the filer is named. */
const FILER_NAMED = new Set(['B13', 'E43', 'B17', 'E47']);
/** NCF types issued to an informal supplier, who is a person: a cédula, or a foreign person's RNC. */
const INFORMAL_SUPPLIER = new Set(['B11', 'E41']);

function line606(document: ReturnPurchaseRecord, filer: ReturnFiler, period: ReturnPeriod): Line606 {
  const checked = document.fiscalNumber ? checkReceivedNcf(document.fiscalNumber) : null;
  const ncfType = checked?.ok ? checked.ncf.type : null;
  const identifier =
    ncfType && FILER_NAMED.has(ncfType)
      ? filerIdentifierOf(filer)
      : dominicanIdentifierOf(document.supplierTaxId, document.supplierTaxIdType, document.supplierTaxIdCountry);
  const paidInTime = paidWithin(document, period);
  return {
    document,
    ncfType,
    identifier,
    paidOn: paidInTime ? document.paidOn : null,
    taxWithheld: paidInTime ? document.taxWithheld : 0,
    incomeTaxWithheld: paidInTime ? document.incomeTaxWithheld : 0,
  };
}

/**
 * Whether the document's payment, and the withholding made with it, is this period's: paid after
 * the period, both belong to the month it happened, and this month's line says only that the bill
 * was received. The IT-1 reads the same rule, so its withholdings agree with the 606's.
 */
export function paidWithin(document: ReturnPurchaseRecord, period: ReturnPeriod): boolean {
  return document.paidOn !== null && document.paidOn.slice(0, 7) <= periodMonth(period);
}

/** The 606 field numbers a line cannot be filed without, as the DGII's tool validates them. */
function missingFields(line: Line606): number[] {
  const fields: number[] = [];
  if (line.ncfType && INFORMAL_SUPPLIER.has(line.ncfType) && !isPersonalDominicanIdentifier(line.identifier)) fields.push(1);
  // A withholding always travels with its payment date: `line606` holds a withholding back to the
  // month the bill is paid in, so field 7 is never missing on a line that carries one.
  if (line.document.servicesAmount + line.document.goodsAmount <= 0) fields.push(10);
  if (line.incomeTaxWithheld > 0 && !line.document.fiscalAttributes['isrRetentionType']) fields.push(17);
  if (!paymentForm(line)) fields.push(23);
  return fields;
}

/**
 * «Forma de pago»: `06` for a credit note, which is how the 606 reports one whatever method the
 * bill was paid by; `04` (compra a crédito) for a bill still owed at the end of the period; the
 * DGII's code for the method that settled one paid within it. A bill paid by a method with no DGII code has none: it
 * used to be filed as `01` (efectivo), which the taxpayer had never said.
 */
function paymentForm(line: Line606): string {
  if (line.document.kind === 'credit_note') return CREDIT_NOTE_PAYMENT_FORM;
  if (!line.paidOn) return CREDIT_PURCHASE_PAYMENT_FORM;
  return line.document.paymentFiscalCode ?? '';
}

function periodMonth(period: ReturnPeriod): string {
  return `${period.year}-${String(period.month).padStart(2, '0')}`;
}

function record606(line: Line606): string {
  const { document } = line;
  // Refused above when there is none.
  const identifier = line.identifier as DominicanIdentifier;
  return [
    identifier.number,
    DOMINICAN_IDENTIFICATION_TYPES[identifier.document],
    // The 606's own columns, from what the market asked the purchase to state, by the keys
    // `markets/do/purchases.ts` declares. Checked above: nothing is filed unclassified.
    document.fiscalAttributes['purchaseCategory'],
    document.fiscalNumber ?? '',
    document.modifiedFiscalNumber ?? '',
    compactDate(document.date),
    line.paidOn ? compactDate(line.paidOn) : '',
    // Amounts as the DGII's tool writes them (`formats.ts`, R-10): the columns its validation marks
    // optional are blank without an amount; «monto facturado» and «ITBIS por adelantar», which the
    // tool computes into the row, and «ITBIS facturado» always carry one.
    optionalAmount(document.servicesAmount),
    optionalAmount(document.goodsAmount),
    dgiiAmount(document.servicesAmount + document.goodsAmount),
    dgiiAmount(document.taxAmount),
    optionalAmount(line.taxWithheld),
    optionalAmount(document.taxProportional),
    optionalAmount(document.taxToCost),
    // ITBIS por adelantar: ITBIS facturado minus ITBIS llevado al costo, as the DGII's tool computes
    // it. On a credit note, the ITBIS it gives back: the credit the buyer no longer carries.
    dgiiAmount(Math.max(0, document.taxAmount - document.taxToCost)),
    // ITBIS percibido: a perception regime the product does not operate.
    optionalAmount(0),
    line.incomeTaxWithheld > 0 ? (document.fiscalAttributes['isrRetentionType'] ?? '') : '',
    optionalAmount(line.incomeTaxWithheld),
    // ISR percibido: likewise.
    optionalAmount(0),
    optionalAmount(document.exciseAmount),
    optionalAmount(document.otherTaxes),
    optionalAmount(document.serviceCharge),
    paymentForm(line),
  ].join('|');
}

/** The first ten offenders, named: a count alone does not tell anyone what to fix. */
function name(documents: readonly ReturnPurchaseRecord[], describe: (document: ReturnPurchaseRecord) => string): string {
  return documents.slice(0, 10).map(describe).join(', ');
}

/** A refusal, typed once so each one is a `MarketReturnResult` and not a shape of its own. */
function refuse(messageKey: string, params: Record<string, string | number>): MarketReturnResult {
  return { refusal: { messageKey, params } };
}
