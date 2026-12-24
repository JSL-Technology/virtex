import { DetailedCellError, HyperFormula } from 'hyperformula';
import { Subject } from 'rxjs';
import { ErpAnswer, ErpReference, ErpValues } from './erp-values';
import { completeCalls, missingFigure, registerErpFunctions } from './erp-functions';

/**
 * The figures of the ERP in the engine the sheet really uses. Every one was refused at registration,
 * with a line in the console, and the cell said `#NAME?` — with the grid replaced by a double, no test
 * could see it.
 */
const VARIABLES = [
  { nameEn: 'TOTAL_SALES', nameEs: 'VENTA_TOTAL', module: 'FINANCIAL' },
  { nameEn: 'EBITDA', nameEs: 'EBITDA', module: 'COSTS' },
  { nameEn: 'PRODUCT_COST', nameEs: 'COSTO_PRODUCTO', module: 'INVENTORY', params: ['ref'] },
];

describe('ERP figures in a sheet', () => {
  const asked: ErpReference[][] = [];
  let answers: Subject<Record<string, ErpAnswer>>;
  let figures: ErpValues;
  let engine: HyperFormula;

  const sheet = (rows: (string | number)[][]) => {
    figures = new ErpValues(
      (references) => {
        asked.push(references);
        return (answers = new Subject());
      },
      () => engine.rebuildAndRecalculate(),
    );
    const names = registerErpFunctions(VARIABLES);
    const written = rows.map((row) => row.map((cell) => completeCalls(cell, names) as string));
    engine = HyperFormula.buildFromArray(written, { licenseKey: 'gpl-v3', context: figures });
  };
  const at = (row: number, col = 0) => engine.getCellValue({ sheet: 0, row, col });
  const reason = (row: number) => missingFigure((at(row) as DetailedCellError).message);

  beforeEach(() => (asked.length = 0));
  afterEach(() => {
    figures.close();
    engine.destroy();
  });

  it('are asked once, together, and every formula that uses them follows', async () => {
    sheet([['=TOTAL_SALES()'], ['=ROUND(VENTA_TOTAL()/12, 2)'], ['=TOTAL_SALES*2'], ['SKU-1'], ['=PRODUCT_COST(A4)+1']]);
    expect(reason(0)?.key).toBe('datasheets.value_loading');
    await Promise.resolve();
    expect(asked).toEqual([[{ name: 'TOTAL_SALES', params: [] }, { name: 'PRODUCT_COST', params: ['SKU-1'] }]]);

    answers.next({ TOTAL_SALES: { value: 1200 }, 'PRODUCT_COST(SKU-1)': { value: 30 } });
    expect([at(0), at(1), at(2), at(4)]).toEqual([1200, 100, 2400, 31]);
    await Promise.resolve();
    expect(asked).toHaveLength(1);
  });

  it('say why there is none, and the reason reaches the formulas that depend on it', async () => {
    sheet([['=EBITDA'], ['=A1*2']]);
    await Promise.resolve();
    answers.next({ EBITDA: { error: 'datasheets.you_do_not_have_permission_read', params: { variable: 'EBITDA' } } });
    expect(reason(1)).toEqual({ key: 'datasheets.you_do_not_have_permission_read', params: { variable: 'EBITDA' } });
  });

  it('a question that fails says so instead of loading for ever, and refreshing asks again', async () => {
    sheet([['=TOTAL_SALES()']]);
    await Promise.resolve();
    answers.error(new Error('503'));
    expect(reason(0)?.key).toBe('datasheets.value_unavailable');

    figures.forget();
    engine.rebuildAndRecalculate();
    await Promise.resolve();
    answers.next({ TOTAL_SALES: { value: 7 } });
    expect(at(0)).toBe(7);
  });

  it('a snapshot shows the figures it kept, without asking', async () => {
    sheet([['=1']]);
    figures.restore({ TOTAL_SALES: 900 });
    engine.setCellContents({ sheet: 0, row: 0, col: 0 }, '=VENTA_TOTAL()');
    await Promise.resolve();
    expect([at(0), asked, figures.values()]).toEqual([900, [], { TOTAL_SALES: 900 }]);
  });

  it('only the ones a cell uses are asked for', async () => {
    sheet([['=2+2']]);
    await Promise.resolve();
    expect(asked).toEqual([]);
  });

  it.each([
    ['=TOTAL_SALES/12', '=TOTAL_SALES()/12'],
    ['=venta_total + EBITDA', '=venta_total() + EBITDA()'],
    ['=TOTAL_SALES ()', '=TOTAL_SALES ()'],
    ['=IF(A1="TOTAL_SALES", EBITDA, 0)', '=IF(A1="TOTAL_SALES", EBITDA(), 0)'],
    ['=TOTAL_SALES_2', '=TOTAL_SALES_2'],
    ['TOTAL_SALES', 'TOTAL_SALES'],
    [12, 12],
  ])('%s is read as %s', (typed, read) => {
    expect(completeCalls(typed, ['TOTAL_SALES', 'VENTA_TOTAL', 'EBITDA'])).toBe(read);
  });

  it('an error of the sheet itself is its own', () => {
    sheet([['=1/0']]);
    expect(reason(0)).toBeNull();
  });
});
