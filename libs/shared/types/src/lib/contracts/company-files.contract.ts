/** What the document repository, the data sheets and the import screens keep. */

/** What an entry of the document repository is. */
export enum DocumentNodeKind {
  FOLDER = 'FOLDER',
  FILE = 'FILE',
}
export type DocumentNodeKindValue = `${DocumentNodeKind}`;

/**
 * What a stored file is for, when it is a reusable model rather than a record.
 *
 * `NONE` is the ordinary case: a signed contract, a scanned bill, a photograph of a delivery.
 */
export enum DocumentTemplateType {
  NONE = 'NONE',
  INVOICE = 'INVOICE',
  QUOTE = 'QUOTE',
  EMAIL = 'EMAIL',
  CONTRACT = 'CONTRACT',
  OTHER = 'OTHER',
}
export type DocumentTemplateTypeValue = `${DocumentTemplateType}`;

/** How an import or an export ended. */
export enum DataTransferStatus {
  /** Every row written (import) or the file produced (export). */
  COMPLETED = 'COMPLETED',
  /** Checked only — `mode=validate` — and nothing was written. */
  VALIDATED = 'VALIDATED',
  /** Refused before writing anything: at least one row did not pass. */
  FAILED = 'FAILED',
  /** Writing stopped part-way (a row passed the checks and was then refused). */
  PARTIAL = 'PARTIAL',
}
export type DataTransferStatusValue = `${DataTransferStatus}`;

/** Which way the file went. */
export enum DataTransferKind {
  EXPORT = 'EXPORT',
  IMPORT = 'IMPORT',
}
export type DataTransferKindValue = `${DataTransferKind}`;

/** The formats a file of records is read and written in. */
export const DATA_TRANSFER_FORMATS = ['csv', 'xlsx'] as const;
export type DataTransferFormat = (typeof DATA_TRANSFER_FORMATS)[number];

/** Whether the file is only checked, or its rows recorded. */
export const DATA_TRANSFER_MODES = ['validate', 'commit'] as const;
export type DataTransferMode = (typeof DATA_TRANSFER_MODES)[number];

/** How the file's columns were recognised. */
export const COLUMN_MAPPING_SOURCES = ['template', 'headers', 'ai'] as const;
export type ColumnMappingSource = (typeof COLUMN_MAPPING_SOURCES)[number];

/** What a cell shows its content as; without one, as text. */
export const DATASHEET_CELL_TYPES = ['number', 'currency', 'date'] as const;
export type DatasheetCellType = (typeof DATASHEET_CELL_TYPES)[number];

/** Whether a data sheet reads today's figures or the ones it was saved with. */
export enum DatasheetMode {
  LIVE = 'live',
  SNAPSHOT = 'snapshot',
}
export type DatasheetModeValue = `${DatasheetMode}`;
