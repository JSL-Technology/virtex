import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { of, throwError, timer } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import { HttpErrorResponse } from '@angular/common/http';
import { DatasheetGridComponent } from '../../components/datasheet-grid.component';
import { DatasheetSidebarComponent } from '../../components/datasheet-sidebar.component';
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
  cells: unknown[][] = [];
  load(cells: unknown[][] | undefined): void {
    this.cells = cells ?? [];
  }
  getCells(): unknown[][] {
    return this.cells;
  }
}

@Component({ selector: 'app-datasheet-sidebar', standalone: true, template: '' })
class SidebarStub {
  @Input() activeTab?: string;
  @Output() readonly importRequested = new EventEmitter<string>();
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
  const book = { id: 'b1', name: 'Presupuesto', mode: 'live', sheets: [{ name: 'Sheet1', cells: [['QA', 1]] }] };
  const service = { getBook: jest.fn(), getVariables: jest.fn(() => of([])), saveBook: jest.fn(() => of({ id: 'b1' })) };

  async function open() {
    TestBed.configureTestingModule({
      imports: [DatasheetEditorPage],
      providers: [
        { provide: DatasheetVariablesService, useValue: service },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: 'b1' }) } } },
      ],
    });
    TestBed.overrideComponent(DatasheetEditorPage, {
      remove: { imports: [DatasheetGridComponent, DatasheetSidebarComponent] },
      add: { imports: [GridStub, SidebarStub] },
    });
    const fixture = TestBed.createComponent(DatasheetEditorPage);
    fixture.detectChanges();
    await settled(fixture);
    return { fixture, page: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  beforeEach(() => jest.clearAllMocks());

  it('si la hoja no se pudo leer, no se puede guardar una vacía encima', async () => {
    service.getBook.mockReturnValue(unavailable());
    const { page, el } = await open();

    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    expect((el.querySelector('.editor-container') as HTMLElement).style.display).toBe('none');
    await page.saveBook();
    expect(service.saveBook).not.toHaveBeenCalled();
  });

  it('reintentar la abre, y entonces sí se guarda lo que contiene', async () => {
    service.getBook.mockReturnValueOnce(unavailable()).mockReturnValue(of(book));
    const { fixture, page, el } = await open();

    (el.querySelector('[role="alert"] button') as HTMLButtonElement).click();
    await settled(fixture);
    expect(el.querySelector('[role="alert"]')).toBeNull();

    page.grid.load(book.sheets[0].cells);
    await page.saveBook();
    expect(service.saveBook).toHaveBeenCalledWith(expect.objectContaining({ id: 'b1', sheets: [{ name: 'Sheet1', cells: [['QA', 1]] }] }));
  });
});
