import type { MarketReturnFiling, MarketReturnResult, ReturnDataset, ReturnWithholdingSuffered } from '../../contracts';
import { dominicanIdentifierOf, type DominicanIdentifier } from '../identity';
import { compactDate, digitsOnly, filerIdentifierOf, money, round2 } from './formats';

/**
 * Formato de envío 623 — Retenciones del Estado.
 *
 * Filed by a SUPPLIER of the State: what public bodies withheld from it, as income tax, when they
 * paid (the 5 % of art. 309, lit. e of the Código Tributario). The DGII carries the withholdings
 * into the annual return, IR-2 casilla 14 «Retenciones entidades del Estado (viene del formato de
 * envío 623)» (Comunidad de Ayuda DGII, `docs/fiscal/do-republica-dominicana/_fuentes`, W-19).
 *
 * ## The file, as the DGII's own tool writes it
 *
 * Taken from the macro of `FormatoenvioRetencionesEstado623.xls` v1.5.1
 * (`docs/fiscal/do-republica-dominicana/10-formatos-envio/core/`), `ExportToTextFile` with no
 * separator: a POSITIONAL file, unlike the pipe-delimited 606-609.
 *
 * Header — `623`, the filer's RNC or cédula padded right with spaces to 11, the fiscal year (4), the
 * closing date without its slash (`3112`, `3103`, `3006`, `3009`), the record count padded left with
 * zeros to 12 and the total withheld, two decimals, padded left with zeros to 16.
 *
 * Detail, one line per withholding:
 *
 * | # | Field                   | Width | Padding                  |
 * |---|-------------------------|-------|--------------------------|
 * | 1 | RNC Entidad del Estado  | 9     | right, spaces            |
 * | 2 | Período (`AAAAMM`)      | 6     | left, zeros              |
 * | 3 | Fecha de Retención      | 8     | left, zeros              |
 * | 4 | Valor de Retención      | 19    | left, zeros (`0.00`)     |
 * | 5 | Número de Referencia    | 19    | left, zeros              |
 * | 6 | Tipo de Referencia      | 19    | left, spaces             |
 * | 7 | Banco                   | 40    | left, spaces             |
 *
 * Every line, the last one included, ends in CRLF: the macro prints each with `Print #FNum,
 * WholeLine`, without the trailing `;` the 606-609 tools put on their last record.
 *
 * ## What the tool refuses, refused here first
 *
 * An RNC of the entity that is not 9 digits with its check digit, or is the filer's own; a period
 * outside the declared fiscal year; a withholding of zero; a reference type other than «Transferencia»
 * or «Cheque»; an empty bank. The tool also refuses a file with no record at all.
 *
 * ## Read from the product
 *
 * A receipt from a customer recorded as `GOVERNMENT` that withheld income tax. The withholding date
 * is the receipt's; the period is the month of that date — the tool's own check requires the period
 * to fall in the declared fiscal year and the date not to precede it, which a period taken from the
 * invoice would break for a December invoice paid in January. The reference is the receipt's
 * transfer or cheque number; the bank, the account the receipt was deposited at (the tool does not
 * say whose bank it asks for — *verificar con contabilidad*).
 */
export const stateWithholdings623: MarketReturnFiling = {
  code: '623',
  labelKey: 'returns.do.623',
  periodicity: 'ANNUAL',
  // The fiscal-year closings the DGII's tool accepts («Fecha de Cierre»).
  closingMonths: [3, 6, 9, 12],
  mediaType: 'text/plain; charset=utf-8',
  extension: 'txt',
  tracked: false,
  async build(dataset: ReturnDataset): Promise<MarketReturnResult> {
    const filer = filerIdentifierOf(dataset.filer);
    if (!filer) {
      return { refusal: { messageKey: 'compliance.do.report_623_filer_invalid', params: { taxId: dataset.filer.taxId || '—' } } };
    }

    const withholdings = (await dataset.withholdingsSuffered()).filter(
      (row) => row.payerType === 'GOVERNMENT' && round2(row.incomeTaxWithheld) > 0,
    );
    if (withholdings.length === 0) {
      return { refusal: { messageKey: 'compliance.report_623_nothing_withheld' } };
    }

    // The State entity that withheld, by its RNC: the document the paid invoice froze for it, never a
    // nine-digit number taken for one (L-8c).
    const read = withholdings.map((row) => ({ row, payer: dominicanIdentifierOf(row.payerTaxId, row.payerTaxIdType, row.payerTaxIdCountry) }));
    const incomplete = read
      .map(({ row, payer }) => ({ row, missing: missingOf(row, payer, filer) }))
      .filter(({ missing }) => missing.length > 0);
    if (incomplete.length > 0) {
      return {
        refusal: {
          messageKey: 'compliance.do.report_623_record_incomplete',
          params: {
            count: incomplete.length,
            documents: incomplete
              .slice(0, 10)
              .map(({ row, missing }) => `${row.fiscalNumber ?? row.withheldOn} (${row.payerName ?? '—'}: ${missing.join(', ')})`)
              .join('; '),
          },
        },
      };
    }

    const total = round2(withholdings.reduce((sum, row) => sum + round2(row.incomeTaxWithheld), 0));
    const header = [
      '623',
      filer.number.padEnd(11, ' '),
      String(dataset.period.year),
      CLOSING[dataset.period.month],
      String(withholdings.length).padStart(12, '0'),
      money(total).padStart(16, '0'),
    ].join('');
    const lines = [header, ...read.map(({ row, payer }) => record623(row, payer as DominicanIdentifier))];
    return { file: lines.map((line) => `${line}${CRLF}`).join(''), records: withholdings.length };
  },
  // The DGII's tool names it `"DGII_623_" & <RNC>` (`ExportToTextFile`, cell C4 is the RNC): the
  // period follows here, so the files of two years do not take one name in the same folder.
  fileName: (period, context) => {
    const rnc = digitsOnly(context?.filer.taxId);
    return `DGII_623_${rnc ? `${rnc}_` : ''}${period.year}${String(period.month).padStart(2, '0')}.txt`;
  },
};

const CRLF = '\r\n';

/** The «Fecha de Cierre» the tool offers, by closing month, written without its slash. */
const CLOSING: Readonly<Record<number, string>> = { 3: '3103', 6: '3006', 9: '3009', 12: '3112' };

/** What the tool calls each way of being paid; it offers no other. */
const REFERENCE_TYPE: Readonly<Partial<Record<ReturnWithholdingSuffered['method'], string>>> = {
  TRANSFER: 'Transferencia',
  CHECK: 'Cheque',
};

/** The tool's own column numbers of what it would reject on this withholding. */
function missingOf(row: ReturnWithholdingSuffered, payer: DominicanIdentifier | null, filer: DominicanIdentifier): string[] {
  const missing: string[] = [];
  if (payer?.document !== 'RNC' || payer.number === filer.number) missing.push('1');
  if (!referenceOf(row)) missing.push('5');
  if (!REFERENCE_TYPE[row.method]) missing.push('6');
  if (!bankOf(row)) missing.push('7');
  return missing;
}

/** A withholding `missingOf` found complete: its payer is a Dominican RNC. */
function record623(row: ReturnWithholdingSuffered, payer: DominicanIdentifier): string {
  return [
    payer.number.padEnd(9, ' '),
    compactDate(row.withheldOn).slice(0, 6),
    compactDate(row.withheldOn),
    money(row.incomeTaxWithheld).padStart(19, '0'),
    (referenceOf(row) as string).padStart(19, '0'),
    (REFERENCE_TYPE[row.method] as string).padStart(19, ' '),
    (bankOf(row) as string).padStart(40, ' '),
  ].join('');
}

/** The transfer or cheque number, as the tool writes it: upper case, at most 19 characters. */
function referenceOf(row: ReturnWithholdingSuffered): string | null {
  const reference = unaccented(row.reference ?? '').replace(/[^A-Za-z0-9]+/g, '').toUpperCase();
  return reference && reference.length <= 19 ? reference : null;
}

/** The bank, as the tool writes it: upper case, at most 40 characters. */
function bankOf(row: ReturnWithholdingSuffered): string | null {
  const bank = unaccented(row.bankName ?? '').replace(/[^A-Za-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
  return bank ? bank.slice(0, 40).trim() : null;
}

function unaccented(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '');
}
