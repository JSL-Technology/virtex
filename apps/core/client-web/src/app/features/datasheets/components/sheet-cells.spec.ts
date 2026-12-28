import { cellAddress, parseAddress, toCells, toRows } from './sheet-cells';

describe('sheet cells', () => {
  it.each([[0, 0, 'A1'], [9, 25, 'Z10'], [0, 26, 'AA1'], [4, 701, 'ZZ5'], [0, 702, 'AAA1']])('row %i, column %i is %s, there and back', (row, col, address) => {
    expect(cellAddress(row, col)).toBe(address);
    expect(parseAddress(address)).toEqual({ row, col });
  });

  it('keeps only what holds something, and opens it where it was', () => {
    const rows = [[null, '=TOTAL_SALES()', ''], [0, null, null], [false, null, null]];
    const cells = toCells(rows, (row, col) => (row === 0 && col === 1 ? 'currency' : row === 1 && col === 2 ? 'date' : undefined));
    expect(cells).toEqual({ B1: { v: '=TOTAL_SALES()', t: 'currency' }, A2: { v: 0 }, C2: { v: null, t: 'date' }, A3: { v: false } });

    const opened = toRows(cells, 2, 5);
    expect(opened.rows).toEqual([[null, '=TOTAL_SALES()', null, null, null], [0, null, null, null, null], [false, null, null, null, null]]);
    expect(opened.types).toEqual([{ row: 0, col: 1, type: 'currency' }, { row: 1, col: 2, type: 'date' }]);
  });

  it('a new book opens on a blank sheet', () => {
    expect(toRows(null, 2, 2)).toEqual({ rows: [[null, null], [null, null]], types: [] });
  });
});
