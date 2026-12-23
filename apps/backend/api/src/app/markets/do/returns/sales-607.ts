import type { MarketReturnFiling, MarketReturnResult, ReturnDataset, ReturnSalesRecord } from '../../contracts';
import { declaredSales } from './declared-sales';
import { electronicIssuerDispensation } from './electronic-issuer-dispensation';
import { simplifiedRegimeDispensation } from './simplified-regime-dispensation';
import { compactDate, digitsOnly, dgiiPeriod, fileName, fileOf, identificationType, LINE_BREAK, money, optionalAmount, dgiiAmount, round2 } from './formats';

/**
 * 607 — Ventas de bienes y servicios.
 *
 * One record per comprobante issued in the period, including credit and debit notes, and including
 * an invoice a credit note later reversed in full: it was a sale of its month and its note reports
 * the reversal, so leaving it out subtracted the sale twice. Only an ANNULLED comprobante is not a
 * sale — that one is the 608's. *Verificar con contador local.*
 *
 * Checked against the DGII's own tool («Herramienta de Envío Formato 607», NG 07-2018 y 05-2019),
 * its instructivo, and the DGII's official answers in its Comunidad de Ayuda (2019, 2025):
 *
 * * A factura de consumo (B02 / E32) whose «monto facturado» is under RD$250,000 is NOT a line of
 *   the TXT: Norma General 10-18 sets that threshold from July 2018, and those invoices are declared
 *   in the «Resumen General de Facturas de Consumo» of the Oficina Virtual instead — `607-FC`
 *   produces its figures. One of RD$250,000 or more is a line, with the buyer's identification.
 *   A till ticket is a factura de consumo like any other.
 * * Every line identifies the buyer — RNC (1), cédula (2) or passport / foreign tax id (3) —
 *   except a credit or debit note on a factura de consumo under the threshold, which the tool lets
 *   through without one.
 * * «Tipo de ingreso» is ONE digit, 1 to 6: the tool writes `Mid(campo, 2, 1)` of the list's `01`
 *   to `06` and refuses any other length.
 * * «Monto facturado» is not less than the ITBIS facturado, and a line that is not a credit note
 *   states how it was paid in at least one of the seven columns 17 to 23.
 */
export const FORMAT_607_BOXES = [
  'RNC/Cédula o Pasaporte',
  'Tipo Identificación',
  'Número Comprobante Fiscal',
  'Número Comprobante Fiscal Modificado',
  'Tipo de Ingreso',
  'Fecha Comprobante',
  'Fecha de Retención',
  'Monto Facturado',
  'ITBIS Facturado',
  'ITBIS Retenido por Terceros',
  'ITBIS Percibido',
  'Retención Renta por Terceros',
  'ISR Percibido',
  'Impuesto Selectivo al Consumo',
  'Otros Impuestos/Tasas',
  'Monto Propina Legal',
  'Efectivo',
  'Cheque/Transferencia/Depósito',
  'Tarjeta Débito/Crédito',
  'Venta a Crédito',
  'Bonos o Certificados de Regalo',
  'Permuta',
  'Otras Formas de Ventas',
] as const;

/** Norma General 10-18: from July 2018, a factura de consumo is a 607 line from this amount up. */
export const CONSUMER_INVOICE_THRESHOLD = 250_000;
/** Facturas de consumo: the paper B02 and the electronic E32. */
const CONSUMER_TYPES = new Set(['B02', 'E32']);
/** Notes, which modify a comprobante: debit B03 / E33, credit B04 / E34. */
const NOTE_TYPES = new Set(['B03', 'E33', 'B04', 'E34']);
const CREDIT_NOTE_TYPES = new Set(['B04', 'E34']);

export const sales607: MarketReturnFiling = {
  code: '607',
  labelKey: 'returns.do.607',
  periodicity: 'MONTHLY',
  mediaType: 'text/plain; charset=utf-8',
  extension: 'txt',
  tracked: true,
  dispensation: (facts) => simplifiedRegimeDispensation('607', facts) ?? electronicIssuerDispensation('607', facts),
  // A buyer abroad is named by their own country's document, which is not the DGII's to list.
  counterparts: async (dataset) =>
    (await dataset.sales())
      .filter((sale) => !sale.annulled && (sale.counterpartyDocumentCountry ?? 'DO') === 'DO')
      .map((sale) => ({ name: sale.counterpartyName, taxId: sale.counterpartyTaxId })),
  dispensationReadsSales: true,
  async build(dataset: ReturnDataset) {
    // Each line states the income type its document declared (`TipoIngresos`), frozen on it when it
    // was issued (audit 2026-12-13, F-06): never the company's profile as it stands today, which
    // would contradict documents the DGII already received.
    // Not a note on a comprobante the DGII rejected (QA-03): that comprobante is no line of the 607,
    // and a line whose «NCF modificado» the DGII holds as void is one its tool refuses.
    const sales = declaredSales(await dataset.sales()).declared;
    const types = new Map(sales.map((sale) => [sale.fiscalNumber, typeOf(sale.fiscalNumber, sale.documentType)]));
    const lines = sales.filter((sale) => !isSummarised(sale, types));

    const incomplete = lines
      .map((sale) => ({ sale, fields: missingFields(sale, types) }))
      .filter((entry) => entry.fields.length > 0);
    if (incomplete.length > 0) {
      return refuse('compliance.report_607_record_incomplete', {
        count: incomplete.length,
        documents: incomplete.slice(0, 10).map(({ sale, fields }) => `${sale.fiscalNumber} (${fields.join(', ')})`).join('; '),
      });
    }
    return fileOf('607', dataset.filer.taxId, dataset.period, lines.map(record607));
  },
  fileName: (period, context) => fileName('607', period, context?.filer.taxId),
};

/**
 * «Resumen General de Facturas de Consumo (F.C.)» — what is typed into the Oficina Virtual beside
 * the 607 TXT: the number of facturas de consumo issued and their totals. The DGII's official answer
 * (Comunidad de Ayuda, 2025) is that it covers EVERY factura de consumo of the period, including
 * those of RD$250,000 or more that are also lines of the TXT. A period with nothing to declare is
 * typed as zeros.
 *
 * Not a file the DGII receives: the figures to type, under the names the form gives them. The form
 * also asks for a «Tipo de venta» whose list the DGII does not publish outside the Oficina Virtual;
 * it is chosen there.
 */
export const consumerInvoices607: MarketReturnFiling = {
  code: '607-FC',
  labelKey: 'returns.do.607_fc',
  periodicity: 'MONTHLY',
  mediaType: 'text/plain; charset=utf-8',
  extension: 'txt',
  // Filed with the 607, whose own generation the calendar tracks.
  tracked: false,
  dispensation: (facts) => simplifiedRegimeDispensation('607-FC', facts),
  async build(dataset: ReturnDataset) {
    const consumer = declaredSales(await dataset.sales()).declared.filter((sale) =>
      CONSUMER_TYPES.has(typeOf(sale.fiscalNumber, sale.documentType)),
    );
    const sum = (pick: (sale: ReturnSalesRecord) => number) => money(round2(consumer.reduce((total, sale) => total + pick(sale), 0)));
    const belowThreshold = consumer.filter((sale) => sale.netAmount < CONSUMER_INVOICE_THRESHOLD).length;
    const lines = [
      `Resumen General de Facturas de Consumo (F.C.) — RNC ${digitsOnly(dataset.filer.taxId)} — período ${dgiiPeriod(dataset.period)}`,
      `Cantidad NCFs Emitidos de F.C.|${consumer.length}`,
      `Total Monto Facturado|${sum((sale) => sale.netAmount)}`,
      `Total ITBIS Facturado|${sum((sale) => sale.taxAmount)}`,
      `Impuesto Selectivo al Consumo|${sum((sale) => sale.exciseAmount)}`,
      `Total Otros Impuestos/Tasas|${sum((sale) => sale.otherTaxes)}`,
      `Total Monto Propina Legal|${sum((sale) => sale.serviceCharge)}`,
      // Whether the TXT is needed at all: with only facturas de consumo under the threshold, the
      // DGII asks for the box «Marcar sólo si remitirá Factura(s) de Consumo menores de
      // RD$250,000.00» and no TXT.
      `De ellas, menores de RD$250,000.00|${belowThreshold}`,
    ];
    return { file: lines.join(LINE_BREAK), records: consumer.length };
  },
  fileName: (period) => `DGII_607_FC_${dgiiPeriod(period)}.txt`,
};

/** «01 Ingresos por operaciones (no financieros)»: what an ordinary sale is, and the e-CF's default. */
/** `01`…`06`, as the one digit the 607 carries; null for anything else. */
export function incomeTypeDigit(code: string | undefined): string | null {
  const match = /^0?([1-6])$/.exec((code ?? '').trim());
  return match ? match[1] : null;
}

/** The comprobante type: the one recorded, or read from the number itself. */
export function typeOf(fiscalNumber: string, recorded: string | null): string {
  if (recorded && /^[BE]\d{2}$/.test(recorded)) return recorded;
  return fiscalNumber.slice(0, 3).toUpperCase();
}

/** A factura de consumo under the threshold: declared in the summary, not as a line. */
function isSummarised(sale: ReturnSalesRecord, types: ReadonlyMap<string, string>): boolean {
  return CONSUMER_TYPES.has(types.get(sale.fiscalNumber) ?? '') && sale.netAmount < CONSUMER_INVOICE_THRESHOLD;
}

/** The 607 field numbers a line cannot be filed without, as the DGII's tool validates them. */
function missingFields(sale: ReturnSalesRecord, types: ReadonlyMap<string, string>): number[] {
  const fields: number[] = [];
  const type = types.get(sale.fiscalNumber) ?? '';
  const modifiedType = sale.modifiedFiscalNumber ? typeOf(sale.modifiedFiscalNumber, null) : '';
  const identificationWaived =
    NOTE_TYPES.has(type) && CONSUMER_TYPES.has(modifiedType) && sale.netAmount < CONSUMER_INVOICE_THRESHOLD;
  const taxId = identificationOf(sale).id;
  if (!identificationWaived && (!taxId || taxId === '00000000000')) fields.push(1);
  if (NOTE_TYPES.has(type) && !sale.modifiedFiscalNumber) fields.push(4);
  if (!incomeTypeDigit(sale.fiscalAttributes['tipoIngreso'])) fields.push(5);
  if (round2(sale.netAmount) < round2(sale.taxAmount)) fields.push(8);
  const settled = Object.values(sale.settlement).reduce((total, amount) => total + amount, 0);
  if (!CREDIT_NOTE_TYPES.has(type) && round2(settled) <= 0) fields.push(17);
  return fields;
}

/** One 607 record: refuses to write a line that is not exactly the published twenty-three boxes. */
function record607(sale: ReturnSalesRecord): string {
  // `missingFields` refused the file for a record without one; reaching here without it is a bug.
  const incomeType = incomeTypeDigit(sale.fiscalAttributes['tipoIngreso']);
  if (!incomeType) throw new Error(`607: ${sale.fiscalNumber} reached the file without an income type`);
  const identification = identificationOf(sale);
  const withheld = sale.taxWithheld > 0 || sale.incomeTaxWithheld > 0;
  const boxes = [
    identification.id,
    identification.type,
    sale.fiscalNumber,
    sale.modifiedFiscalNumber ?? '',
    incomeType,
    compactDate(sale.issueDate),
    // 7 — only when something was withheld; the DGII requires it then and refuses it otherwise.
    withheld && sale.withheldOn ? compactDate(sale.withheldOn) : '',
    // Amounts as the DGII's tool writes them (`formats.ts`, R-10): «monto facturado» and «ITBIS
    // facturado» always; every other column its validation lets stay empty, blank without an amount.
    dgiiAmount(sale.netAmount),
    dgiiAmount(sale.taxAmount),
    optionalAmount(sale.taxWithheld),
    // ITBIS percibido: a perception regime the product does not operate. Blank, not omitted: the
    // record is positional.
    optionalAmount(0),
    optionalAmount(sale.incomeTaxWithheld),
    // ISR percibido: likewise.
    optionalAmount(0),
    optionalAmount(sale.exciseAmount),
    optionalAmount(sale.otherTaxes),
    optionalAmount(sale.serviceCharge),
    optionalAmount(sale.settlement.cash),
    optionalAmount(sale.settlement.transfer),
    optionalAmount(sale.settlement.card),
    optionalAmount(sale.settlement.credit),
    optionalAmount(sale.settlement.giftCard),
    optionalAmount(sale.settlement.swap),
    optionalAmount(sale.settlement.other),
  ];
  if (boxes.length !== FORMAT_607_BOXES.length) {
    throw new Error(`607 record has ${boxes.length} boxes; the format has ${FORMAT_607_BOXES.length}`);
  }
  return boxes.join('|');
}

/**
 * Fields 1 and 2 of a 607 line: the buyer's identifier and its kind, `1` RNC, `2` cédula, `3`
 * pasaporte (QA-04).
 *
 * The DGII's tool checks an RNC or a cédula as nine or eleven digits and takes any value for a
 * pasaporte (`ValidarIdentificacion`, `EnumTipoIdentificacion.Pasaporte = 3`): type 3 is where a
 * buyer without a Dominican document is filed, with their identifier as it is, letters included.
 * Every identifier used to be stripped to its digits, so a passport `X1234567` was filed as
 * `1234567`. The kind is the one the document froze with the number; a number recorded without it
 * is read by its shape, and one with a letter is no RNC.
 */
function identificationOf(sale: ReturnSalesRecord): { id: string; type: string } {
  const raw = (sale.counterpartyTaxId ?? '').trim();
  if (!raw) return { id: '', type: '' };
  const kind = sale.counterpartyDocumentType?.trim().toUpperCase() || null;
  const issuedBy = sale.counterpartyDocumentCountry?.trim().toUpperCase() || null;
  const foreign = kind && issuedBy ? issuedBy !== 'DO' : /[A-Za-z]/.test(raw);
  if (foreign) {
    const id = raw.toUpperCase().replace(/[^0-9A-ZÑ]/g, '');
    return { id, type: id ? '3' : '' };
  }
  const digits = digitsOnly(raw);
  if (kind === 'RNC') return { id: digits, type: '1' };
  if (kind === 'CEDULA') return { id: digits, type: '2' };
  return { id: digits, type: identificationType(digits) };
}

function refuse(messageKey: string, params: Record<string, string | number>): MarketReturnResult {
  return { refusal: { messageKey, params } };
}
