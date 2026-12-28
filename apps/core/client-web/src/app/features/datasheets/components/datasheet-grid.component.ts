import { Component, ElementRef, OnDestroy, OnInit, ViewEncapsulation, afterNextRender, effect, inject, input, output, viewChild } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { HotTableComponent } from '@handsontable/angular-wrapper';
import { registerAllModules } from 'handsontable/registry';
import Handsontable from 'handsontable';
import { DetailedCellError, HyperFormula } from 'hyperformula';
import { isIsoDate } from '@virtex/shared/formats';
import { FormatService } from '@virtex/shared/ui-i18n';
import type { DatasheetCellType } from '@virtex/shared/types';
import { DatasheetVariablesService, ERPVariable, SheetSnapshot } from '../services/datasheet-variables.service';
import { ErpValues } from '../services/erp-values';
import { completeCalls, missingFigure, registerErpFunctions } from '../services/erp-functions';
import { CellContent, SheetCells, cellAddress, toCells, toRows } from './sheet-cells';

registerAllModules();

/** The blank sheet a new book opens on. */
const MIN_ROWS = 100;
const MIN_COLS = 26;

/** The cell a person is on: where it is and what they wrote in it, which the formula bar shows. */
export interface SelectedCell {
  address: string;
  content: string;
}

type CellMeta = Handsontable.CellProperties & { sheetType?: DatasheetCellType };

/**
 * The cells: Handsontable for the grid and HyperFormula for the formulas, with the ERP's figures as
 * functions of the engine (`erp-functions`).
 *
 * It is built once, with the functions and the book already known: the engine takes the functions it
 * finds when it is created, and one registered afterwards does not exist for it.
 */
@Component({
  selector: 'app-datasheet-grid',
  standalone: true,
  imports: [HotTableComponent],
  template: `<hot-table data-canvas [settings]="settings"></hot-table>`,
  // The grid fills its container, in pixels (`fit`). Handsontable draws nothing without a sized host
  // (QA R3-A06: the editor opened onto a blank area), and «100 %» is a percentage of whatever wrappers
  // its version puts in between: 18 added four without a height, and the sheet was blank again.
  styles: [`
    app-datasheet-grid, app-datasheet-grid hot-table { display: block; width: 100%; height: 100%; }
    app-datasheet-grid .sheet-cell--figure { text-align: right; font-variant-numeric: tabular-nums; }
    app-datasheet-grid .sheet-cell--loading { color: var(--content-secondary); font-style: italic; }
    app-datasheet-grid .sheet-cell--missing { color: var(--error-text); }
  `],
  encapsulation: ViewEncapsulation.None,
})
export class DatasheetGridComponent implements OnInit, OnDestroy {
  /** The book is only being looked at: its cells do not open and the menu does not insert or delete. */
  readonly readOnly = input(false);
  readonly variables = input.required<readonly ERPVariable[]>();
  readonly cells = input<SheetCells | null>(null);
  /** The figures the sheet keeps; without them, today's are asked. */
  readonly snapshot = input<SheetSnapshot | null>(null);

  readonly selected = output<SelectedCell>();
  /** The person changed something that saving would keep. */
  readonly edited = output<void>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly variablesService = inject(DatasheetVariablesService);
  private readonly format = inject(FormatService);
  private readonly translate = inject(TranslateService);
  private readonly hotTable = viewChild(HotTableComponent);
  private readonly figures = new ErpValues((references) => this.variablesService.resolveVariables(references), () => this.recalculate());
  private resizes?: ResizeObserver;

  protected settings!: Handsontable.GridSettings;

  private get hot(): Handsontable | undefined {
    return this.hotTable()?.hotInstance ?? undefined;
  }

  constructor() {
    afterNextRender(() => {
      this.resizes = new ResizeObserver(() => this.fit());
      this.resizes.observe(this.host.nativeElement);
    });
    effect(() => {
      const readOnly = this.readOnly();
      this.hot?.updateSettings({ readOnly, contextMenu: !readOnly });
    });
  }

  ngOnInit(): void {
    const { rows, types } = toRows(this.cells(), MIN_ROWS, MIN_COLS);
    const kept = this.snapshot();
    if (kept) this.figures.restore(kept.values);
    const names = registerErpFunctions(this.variables());
    this.settings = {
      data: rows,
      cell: types.map(({ row, col, type }) => ({ row, col, sheetType: type })),
      colHeaders: true,
      rowHeaders: true,
      themeName: 'ht-theme-main',
      licenseKey: 'non-commercial-and-evaluation',
      formulas: {
        engine: { hyperformula: HyperFormula, context: this.figures },
        sheetName: 'Sheet1',
      },
      readOnly: this.readOnly(),
      contextMenu: !this.readOnly(),
      renderer: (...cell: Parameters<typeof Handsontable.renderers.TextRenderer>) => this.draw(...cell),
      // A six-figure amount on one line: at the default width it was cut in two.
      colWidths: 96,
      manualColumnResize: true,
      manualRowResize: true,
      autoWrapRow: true,
      autoWrapCol: true,
      outsideClickDeselects: false,
      afterSelectionEnd: (row: number, col: number) => this.tellSelected(row, col),
      beforeChange: (changes: (Handsontable.CellChange | null)[]) => {
        for (const change of changes) if (change) change[3] = completeCalls(change[3], names) as CellContent;
      },
      afterChange: (_changes: unknown, source: string) => {
        if (source === 'loadData' || source === 'updateData') return;
        this.edited.emit();
        this.tellSelected();
      },
    } as Handsontable.GridSettings;
  }

  ngOnDestroy(): void {
    this.resizes?.disconnect();
    this.figures.close();
    // The instance owns DOM nodes and listeners that outlive the component unless it is destroyed.
    const instance = this.hot;
    if (instance && !instance.isDestroyed) instance.destroy();
  }

  /** The sheet's contents, formulas included, for saving. */
  getCells(): SheetCells {
    const hot = this.hot;
    if (!hot) return this.cells() ?? {};
    return toCells(hot.getSourceDataArray() as CellContent[][], (row, col) => (hot.getCellMeta(row, col) as CellMeta).sheetType);
  }

  /** The figures the sheet shows now, for a book that keeps them. */
  figuresNow(): Record<string, string | number> {
    return this.figures.values();
  }

  /** Show the selected cells as text, number, money or date. */
  setCellType(type: DatasheetCellType | 'general'): void {
    const hot = this.hot;
    for (const [fromRow, fromCol, toRow, toCol] of hot?.getSelected() ?? []) {
      for (let row = Math.max(0, Math.min(fromRow, toRow)); row <= Math.max(fromRow, toRow); row++) {
        for (let col = Math.max(0, Math.min(fromCol, toCol)); col <= Math.max(fromCol, toCol); col++) {
          hot?.setCellMeta(row, col, 'sheetType', type === 'general' ? undefined : type);
        }
      }
    }
    hot?.render();
    this.edited.emit();
  }

  /** Write in the selected cell — the first one, if none is. */
  setContent(content: string): void {
    const { row, col } = this.position();
    this.hot?.setDataAtCell(row, col, content);
  }

  /** Write a block from the selected cell, making room for it. One undo takes it back. */
  insertRows(rows: CellContent[][]): void {
    const hot = this.hot;
    if (!hot || !rows.length) return;
    const { row, col } = this.position();
    const missingRows = row + rows.length - hot.countRows();
    const missingCols = col + rows[0].length - hot.countCols();
    if (missingRows > 0) hot.alter('insert_row_below', hot.countRows() - 1, missingRows);
    if (missingCols > 0) hot.alter('insert_col_end', hot.countCols() - 1, missingCols);
    hot.setDataAtCell(rows.flatMap((values, down) => values.map((value, right): [number, number, CellContent] => [row + down, col + right, value])));
  }

  /** Ask the ERP again for every figure on the sheet. */
  refresh(): void {
    this.figures.forget();
    this.recalculate();
  }

  private position(): { row: number; col: number } {
    const [row, col] = this.hot?.getSelectedLast() ?? [0, 0];
    return { row: Math.max(0, row), col: Math.max(0, col) };
  }

  private tellSelected(row = this.position().row, col = this.position().col): void {
    if (row < 0 || col < 0) return;
    this.selected.emit({ address: cellAddress(row, col), content: String(this.hot?.getSourceDataAtCell(row, col) ?? '') });
  }

  private recalculate(): void {
    const engine = this.hot?.getPlugin('formulas')?.engine;
    if (!engine) return;
    (engine as unknown as HyperFormula).rebuildAndRecalculate();
    this.hot?.render();
  }

  /** Hidden — another tab is in front — it measures zero, and keeps the size it had. */
  private fit(): void {
    const { clientWidth: width, clientHeight: height } = this.host.nativeElement;
    if (width && height) this.hot?.updateSettings({ width, height });
  }

  /** A cell as it reads: the figure in the company's formats, or why there is none. */
  private draw(...cell: Parameters<typeof Handsontable.renderers.TextRenderer>): void {
    const [hot, td, row, col, , value, properties] = cell;
    Handsontable.renderers.TextRenderer.apply(hot, cell);
    const why = typeof value === 'string' && value.startsWith('#') ? this.missingAt(hot, row, col) : null;
    const loading = why?.key === 'datasheets.value_loading';
    if (loading) td.textContent = this.translate.instant('datasheets.value_loading');
    td.title = why && !loading ? this.translate.instant(why.key, why.params) : '';
    td.classList.toggle('sheet-cell--loading', loading);
    td.classList.toggle('sheet-cell--missing', !loading && typeof value === 'string' && /^#[A-Z/0]+[!?]?$/.test(value));
    const shown = this.shown(value, (properties as CellMeta).sheetType);
    if (shown !== null) td.textContent = shown;
    td.classList.toggle('sheet-cell--figure', typeof value === 'number');
  }

  private shown(value: unknown, type: DatasheetCellType | undefined): string | null {
    if (value === null || value === undefined || value === '') return null;
    if (type === 'date') return isIsoDate(value) ? this.format.date(value) : null;
    if (typeof value !== 'number' || !type) return null;
    return type === 'currency' ? this.format.money(value) : this.format.number(value, '1.2-2');
  }

  private missingAt(hot: Handsontable, row: number, col: number): ReturnType<typeof missingFigure> {
    const { engine, sheetId } = hot.getPlugin('formulas') as unknown as { engine: HyperFormula | null; sheetId: number | null };
    if (!engine || sheetId === null) return null;
    const result = engine.getCellValue({ sheet: sheetId, row: hot.toPhysicalRow(row), col: hot.toPhysicalColumn(col) });
    return result instanceof DetailedCellError ? missingFigure(result.message) : null;
  }
}
