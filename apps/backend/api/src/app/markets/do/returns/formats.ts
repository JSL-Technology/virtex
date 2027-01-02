/**
 * How the DGII writes a field in a «formato de envío», stated once.
 *
 * * Fields are pipe-delimited, one record per line, no trailing delimiter.
 * * Dates are `AAAAMMDD`; a period is `AAAAMM`.
 * * In the «formatos de envío» (606, 607, 609), an amount is written as the DGII's own tool writes
 *   it (`dgiiAmount`): the tool prints each cell with `Trim(.Cells(...))`, VBA's `CStr` of the
 *   number — cents with a dot (it forces the decimal separator to `.`), no thousands separator,
 *   no trailing zeros: `1000`, `1180.5`, `0.07`. A column the tool leaves blank unless an amount
 *   is typed in it is left empty when there is none (`optionalAmount`). The file is then the bytes
 *   the official tool would produce from the same entries (audit 2026-12-18, R-10), which is what
 *   the Oficina Virtual is known to accept. The drafts typed into the Oficina Virtual (IT-1, IR-17)
 *   keep two decimals (`money`), as a person reads them.
 * * An inapplicable text field is left empty.
 * * The first line is the header the DGII expects for the format.
 * * Lines end in CRLF and the last one has no line break: the DGII's own tools (606, 607, 608,
 *   609) write the file with VBA `Print #`, which ends a line in CRLF, and print the last record
 *   with `Print #1, strDetalle;`, which ends it without one. The file is the same bytes the DGII's
 *   tool would produce. The 623 is positional and ends every line, see `state-withholdings-623.ts`.
 */
import type { ReturnFiler, ReturnPeriod } from '../../contracts';
import { roundAmount } from '../../kit/money';
import { dominicanDocumentForKind, dominicanIdentifierOf, type DominicanDocument, type DominicanIdentifier } from '../identity';

/** `AAAAMM` for the report period. */
export function dgiiPeriod(period: ReturnPeriod): string {
  return `${period.year}${String(period.month).padStart(2, '0')}`;
}

/** `AAAAMMDD` from a `YYYY-MM-DD` date. */
export function compactDate(value: string): string {
  return value.slice(0, 10).replace(/-/g, '');
}

/** Two decimals, dot separator, no thousands separator: an amount a person reads or types. */
export function money(value: number): string {
  return round2(value ?? 0).toFixed(2);
}

/**
 * An amount as the DGII's «formato de envío» tool writes its cell: rounded to the cent, dot
 * separator, no thousands separator and no trailing zeros — VBA's `CStr` of the number, which is
 * what `Trim(.Cells(...))` prints (Formato 606, `GenerarArchivo`; 607 and 609 alike).
 */
export function dgiiAmount(value: number): string {
  const rounded = round2(value ?? 0);
  // `String` gives the shortest form that reads back as the same number, as `CStr` does for a
  // cent amount; `-0` (a credit rounded to nothing) is written as the tool writes zero.
  return rounded === 0 ? '0' : String(rounded);
}

/** A column the DGII's tool leaves blank unless an amount is typed in it: empty when there is none. */
export function optionalAmount(value: number): string {
  return round2(value ?? 0) === 0 ? '' : dgiiAmount(value);
}

export function round2(value: number): number {
  return roundAmount(Number(value ?? 0));
}

export function digitsOnly(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}

/**
 * The DGII's «tipo de identificación» of each Dominican document, by the catalogue's code: `1` RNC,
 * `2` cédula. The 606, 607 and 608 write it beside the number. It is read from which document the
 * number is, never from the number's length (L-8c).
 */
export const DOMINICAN_IDENTIFICATION_TYPES: Readonly<Record<DominicanDocument, '1' | '2'>> = { RNC: '1', CEDULA: '2' };

/**
 * Who files, as the Dominican document their number is: the document of the company's kind
 * (`dominicanDocumentForKind`), checked with that document's own digit. Null when the company has
 * not said which kind it is, or its number is not valid as that document.
 */
export function filerIdentifierOf(filer: ReturnFiler): DominicanIdentifier | null {
  return dominicanIdentifierOf(filer.taxId, dominicanDocumentForKind(filer.taxpayerKind), 'DO');
}

/**
 * The header every format carries: its own number, the filer's RNC, the period and the record
 * count. A previous version carried a fifth field (a total) the published header does not have.
 */
export function header(format: string, taxId: string, period: ReturnPeriod, records: number): string {
  return [format, digitsOnly(taxId), dgiiPeriod(period), String(records)].join('|');
}

/** How the DGII's tools end a line. */
export const LINE_BREAK = '\r\n';

/** The file: the header, then one line per record. */
export function fileOf(format: string, taxId: string, period: ReturnPeriod, rows: readonly string[]): { file: string; records: number } {
  return { file: [header(format, taxId, period, rows.length), ...rows].join(LINE_BREAK), records: rows.length };
}

/**
 * `DGII_F_607_131190317_202606.txt`: the name the DGII's own tool gives the file it generates —
 * `"DGII_F_606_" & strRNC & "_" & strPeriodo` (Formato 606, `GenerarArchivo`; the 607, 608 and 609
 * alike), the name the 606 instructivo shows (`DGII_F_606_00100000001_201805.TXT`). An accountant
 * recognises it, and the RNC tells one company's file from another's in the same folder. Without
 * the filer's RNC (never, for a file the product builds: its header carries it) the name keeps the
 * rest.
 */
export function fileName(format: string, period: ReturnPeriod, taxId?: string | null): string {
  const rnc = digitsOnly(taxId);
  return `DGII_F_${format}_${rnc ? `${rnc}_` : ''}${dgiiPeriod(period)}.txt`;
}
