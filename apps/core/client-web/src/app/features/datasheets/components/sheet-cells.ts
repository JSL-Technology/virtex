/** What a cell shows its content as; without one, as it is. */
export type CellType = 'number' | 'currency' | 'date';
export type CellContent = string | number | boolean | null;

export interface SheetCell {
  /** What the person typed: a value or a formula. */
  v: CellContent;
  t?: CellType;
}

/** A sheet as it is kept: by address, and only the cells that hold something. */
export type SheetCells = Record<string, SheetCell>;

export interface SheetRows {
  rows: CellContent[][];
  types: { row: number; col: number; type: CellType }[];
}

/** `0 → A`, `25 → Z`, `26 → AA`. */
export function columnName(col: number): string {
  return (col >= 26 ? columnName(Math.floor(col / 26) - 1) : '') + String.fromCharCode(65 + (col % 26));
}

export const cellAddress = (row: number, col: number): string => `${columnName(col)}${row + 1}`;

export function parseAddress(address: string): { row: number; col: number } | null {
  const match = /^([A-Z]{1,3})([1-9]\d{0,5})$/.exec(address);
  if (!match) return null;
  return { row: Number(match[2]) - 1, col: [...match[1]].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1 };
}

const isEmpty = (value: unknown): boolean => value === null || value === undefined || value === '';

/** The grid's rows as they are kept. */
export function toCells(rows: readonly (readonly CellContent[])[], typeAt: (row: number, col: number) => CellType | undefined): SheetCells {
  const cells: SheetCells = {};
  rows.forEach((columns, row) =>
    columns.forEach((v, col) => {
      const t = typeAt(row, col);
      if (isEmpty(v) && !t) return;
      cells[cellAddress(row, col)] = { v: isEmpty(v) ? null : v, ...(t ? { t } : {}) };
    }),
  );
  return cells;
}

/** The kept cells as rows, at least `minRows` × `minCols`, so that an empty sheet is a sheet and not three rows. */
export function toRows(cells: SheetCells | null | undefined, minRows: number, minCols: number): SheetRows {
  const placed = Object.entries(cells ?? {}).flatMap(([address, cell]) => {
    const at = parseAddress(address);
    return at ? [{ ...at, cell }] : [];
  });
  const height = placed.reduce((most, { row }) => Math.max(most, row + 1), minRows);
  const width = placed.reduce((most, { col }) => Math.max(most, col + 1), minCols);
  const rows = Array.from({ length: height }, () => Array<CellContent>(width).fill(null));
  const types: SheetRows['types'] = [];
  for (const { row, col, cell } of placed) {
    rows[row][col] = cell.v;
    if (cell.t) types.push({ row, col, type: cell.t });
  }
  return { rows, types };
}
