import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { of, throwError, timer } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import { HttpErrorResponse } from '@angular/common/http';
import { ViewportService } from '../../../../core/services/viewport.service';
import { DatasheetGridComponent } from '../../components/datasheet-grid.component';
import { DatasheetSidebarComponent } from '../../components/datasheet-sidebar.component';
import type { SheetCells } from '../../components/sheet-cells';
import { DatasheetVariablesService } from '../../services/datasheet-variables.service';
import { DatasheetEditorPage } from './datasheet-editor.page';

jest.mock('../../components/datasheet-grid.component', () => ({ DatasheetGridComponent: class {} }));
jest.mock('../../components/datasheet-sidebar.component', () => ({ DatasheetSidebarComponent: class {} }));

@Component({
  selector: 'app-datasheet-grid',
  standalone: true,
  template: '',
  providers: [{ provide: DatasheetGridComponent, useExisting: GridStub }],
})
class GridStub {
  @Input() readOnly = false;
  @Input() variables: unknown = undefined;
  @Input() cells: SheetCells | null = null;
  @Input() snapshot: unknown = undefined;
  @Output() readonly selected = new EventEmitter<{ address: string; content: string }>();
  @Output() readonly edited = new EventEmitter<void>();
  readonly written: string[] = [];
  asked = 0;
  getCells = () => this.cells ?? {};
  figuresNow = () => ({ TOTAL_SALES: 1500 });
  setContent = (content: string) => this.written.push(content);
  refresh = () => (this.asked += 1);
  inserted: unknown[][] = [];
  insertRows = (rows: unknown[][]) => (this.inserted = rows);
}

@Component({ selector: 'app-datasheet-sidebar', standalone: true, template: '' })
class SidebarStub {
  @Input() activeTab?: string;
  @Output() readonly imported = new EventEmitter<unknown[][]>();
  @Output() readonly cellTypeChange = new EventEmitter<string>();
}

/**
 * A book that could not be read left the editor open on a blank grid with the book's own id, and
 * «Save» replaced the person's cells with that blank. Found by opening every screen with the network
 * cut (auditoría V-22).
 */
const unavailable = () => timer(0).pipe(switchMap(() => throwError(() => new HttpErrorResponse({ status: 503 }))));

async function settled(fixture: ComponentFixture<DatasheetEditorPage>): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 5));
  await fixture.whenStable();
  fixture.detectChanges();
}

describe('DatasheetEditorPage', () => {
  const cells = { A1: { v: '=TOTAL_SALES()', t: 'currency' }, B2: { v: 1 } };
  const book = { id: 'b1', name: 'Presupuesto', mode: 'live', sheets: [{ id: 's1', name: 'Hoja 1', index: 0, cells, snapshot: null }] };
  const variables = [
    { nameEn: 'TOTAL_SALES', nameEs: 'VENTA_TOTAL', module: 'FINANCIAL' },
    { nameEn: 'PRODUCT_COST', nameEs: 'COSTO_PRODUCTO', module: 'INVENTORY', params: ['ref'] },
  ];
  const compact = signal(false);
  const service = { getBook: jest.fn(), getVariables: jest.fn(), saveBook: jest.fn() };

  async function open(id = 'b1') {
    TestBed.configureTestingModule({
      imports: [DatasheetEditorPage],
      providers: [
        { provide: DatasheetVariablesService, useValue: service },
        { provide: ViewportService, useValue: { compact } },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id }) } } },
      ],
    });
    TestBed.overrideComponent(DatasheetEditorPage, {
      remove: { imports: [DatasheetGridComponent, DatasheetSidebarComponent] },
      add: { imports: [GridStub, SidebarStub] },
    });
    const fixture = TestBed.createComponent(DatasheetEditorPage);
    fixture.detectChanges();
    await settled(fixture);
    const el = fixture.nativeElement as HTMLElement;
    const grid = () => fixture.debugElement.query((node) => node.componentInstance instanceof GridStub)?.componentInstance as GridStub;
    const press = async (name: string) => {
      (el.querySelector(`button[aria-label="${name}"]`) as HTMLButtonElement).click();
      await settled(fixture);
    };
    return { fixture, el, grid, press };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    compact.set(false);
    service.getBook.mockReturnValue(of(book));
    service.getVariables.mockReturnValue(of(variables));
    service.saveBook.mockReturnValue(of(book));
  });

  it('si la hoja no se pudo leer, no hay hoja que guardar encima', async () => {
    service.getBook.mockReturnValue(unavailable());
    const { el } = await open();

    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    expect(el.querySelector('.editor-container')).toBeNull();
  });

  const shown = (el: HTMLElement) => !el.querySelector<HTMLElement>('.sidebar-container')?.hidden;

  it('en un escritorio, el panel está al lado de la hoja', async () => {
    expect(shown((await open()).el)).toBe(true);
  });

  it('en un teléfono la taparía: se abre cuando se pide y se aparta al importar', async () => {
    compact.set(true);
    const { el, press, grid, fixture } = await open();
    expect(shown(el)).toBe(false);
    await press('datasheets.panel');
    expect(shown(el)).toBe(true);

    const rows = [['QA', 1]];
    fixture.debugElement.query((node) => node.componentInstance instanceof SidebarStub).componentInstance.imported.emit(rows);
    await settled(fixture);
    expect(grid().inserted).toEqual(rows);
    expect(shown(el)).toBe(false);
  });

  it('reintentar la abre, y guardar manda la hoja con su identificador y sus celdas', async () => {
    service.getBook.mockReturnValueOnce(unavailable()).mockReturnValue(of(book));
    const { fixture, el, press } = await open();

    (el.querySelector('[role="alert"] button') as HTMLButtonElement).click();
    await settled(fixture);
    expect(el.querySelector('[role="alert"]')).toBeNull();

    await press('datasheets.save');
    expect(service.saveBook).toHaveBeenCalledWith({
      id: 'b1',
      name: 'Presupuesto',
      mode: 'live',
      sheets: [{ id: 's1', name: expect.any(String), index: 0, cells, snapshot: null }],
    });
  });

  it('una hoja nueva se guarda una vez como nueva y después como la misma', async () => {
    const { press } = await open('new');
    await press('datasheets.save');
    await press('datasheets.save');
    expect(service.saveBook.mock.calls.map(([saved]) => [saved.id, saved.sheets[0].id])).toEqual([
      [undefined, undefined],
      ['b1', 's1'],
    ]);
  });

  it('una instantánea guarda las cifras que enseña; volver a «en vivo» pide las de hoy', async () => {
    const { grid, press } = await open();
    await press('datasheets.mode_live');
    await press('datasheets.save');
    const saved = service.saveBook.mock.calls[0][0];
    expect(saved.mode).toBe('snapshot');
    expect(saved.sheets[0].snapshot).toEqual({ takenAt: expect.any(String), values: { TOTAL_SALES: 1500 } });

    await press('datasheets.mode_live');
    expect(grid().asked).toBe(1);
  });

  it('la barra enseña lo que tiene la celda, y Enter lo escribe en ella', async () => {
    const { fixture, el, grid } = await open();
    grid().selected.emit({ address: 'B2', content: '=A1*2' });
    fixture.detectChanges();
    const bar = el.querySelector('.formula-bar input') as HTMLInputElement;
    expect([el.querySelector('.cell-address')?.textContent, bar.value]).toEqual(['B2', '=A1*2']);

    bar.value = '=A1*3';
    bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(grid().written).toEqual(['=A1*3']);
  });

  it('propone las cifras del ERP mientras se escribe, y espera el parámetro de la que lo lleva', async () => {
    const { fixture, el, grid } = await open();
    const bar = el.querySelector('.formula-bar input') as HTMLInputElement;
    const typeAndChoose = (text: string) => {
      bar.value = text;
      bar.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      const offered = [...el.querySelectorAll<HTMLButtonElement>('.suggestion-item')];
      offered[0].click();
      return offered.length;
    };

    expect(typeAndChoose('=100+venta')).toBe(1);
    expect(grid().written).toEqual(['=100+TOTAL_SALES()']);
    typeAndChoose('=costo');
    expect(bar.value).toBe('=PRODUCT_COST("');
    expect(grid().written).toHaveLength(1);
  });
});
