import { registerDecorator, ValidationOptions } from 'class-validator';
import { DATASHEET_CELL_TYPES } from '@virtex/shared/types';

/** Generous for a sheet somebody types; a wall for one that is a database in disguise. */
export const MAX_SHEET_CELLS = 20_000;
const MAX_CELL_LENGTH = 8_192;
const MAX_SNAPSHOT_VALUES = 2_000;
const ADDRESS = /^[A-Z]{1,3}[1-9]\d{0,5}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isScalar = (value: unknown): boolean =>
  value === null ||
  typeof value === 'boolean' ||
  (typeof value === 'number' && Number.isFinite(value)) ||
  (typeof value === 'string' && value.length <= MAX_CELL_LENGTH);

const isCell = (value: unknown): boolean =>
  isRecord(value) &&
  'v' in value &&
  isScalar(value.v) &&
  (value.t === undefined || (DATASHEET_CELL_TYPES as readonly unknown[]).includes(value.t)) &&
  Object.keys(value).every((key) => key === 'v' || key === 't');

export function areSheetCells(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const cells = Object.entries(value);
  return cells.length <= MAX_SHEET_CELLS && cells.every(([address, cell]) => ADDRESS.test(address) && isCell(cell));
}

export function isSheetSnapshot(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.values)) return false;
  const values = Object.entries(value.values);
  return (
    typeof value.takenAt === 'string' &&
    !Number.isNaN(Date.parse(value.takenAt)) &&
    Object.keys(value).length === 2 &&
    values.length <= MAX_SNAPSHOT_VALUES &&
    values.every(([reference, answer]) => reference.length <= 400 && answer !== null && typeof answer !== 'boolean' && isScalar(answer))
  );
}

/**
 * The cells of a sheet, each by its address.
 *
 * It was «any object», while the editor sent a list of rows: every book anyone tried to save answered
 * 400, and what an object could hold was never looked at.
 */
export function IsSheetCells(options?: ValidationOptions) {
  return (target: object, propertyName: string) =>
    registerDecorator({
      name: 'isSheetCells',
      target: target.constructor,
      propertyName,
      options,
      validator: { validate: areSheetCells, defaultMessage: () => `validation.constraints.is_sheet_cells|{"max":${MAX_SHEET_CELLS}}` },
    });
}

export function IsSheetSnapshot(options?: ValidationOptions) {
  return (target: object, propertyName: string) =>
    registerDecorator({
      name: 'isSheetSnapshot',
      target: target.constructor,
      propertyName,
      options,
      validator: { validate: isSheetSnapshot, defaultMessage: () => 'validation.constraints.is_sheet_snapshot' },
    });
}
