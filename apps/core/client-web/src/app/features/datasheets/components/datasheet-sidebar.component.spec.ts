import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { NotificationService } from '../../../core/services/notification';
import { DatasheetSidebarComponent } from './datasheet-sidebar.component';

const DATASETS = [
  { id: 'inventory', set: 'products', columns: ['sku', 'nombre', 'precio'] },
  { id: 'sales', set: 'invoices', columns: ['numero', 'fecha'] },
];

describe('DatasheetSidebarComponent', () => {
  function open() {
    const notifications = { showSuccess: jest.fn(), showWarning: jest.fn(), showInfo: jest.fn(), showHttpError: jest.fn() };
    TestBed.configureTestingModule({
      imports: [DatasheetSidebarComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: NotificationService, useValue: notifications }],
    });
    const fixture = TestBed.createComponent(DatasheetSidebarComponent);
    fixture.componentRef.setInput('activeTab', 'import');
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne((request) => request.url.endsWith('/datasheets/import/modules')).flush(DATASETS);
    fixture.detectChanges();
    const imported: unknown[][][] = [];
    fixture.componentInstance.imported.subscribe((rows) => imported.push(rows));
    const el = fixture.nativeElement as HTMLElement;
    const confirm = () => {
      fixture.detectChanges();
      (el.querySelector('.ds-side__confirm') as HTMLButtonElement).click();
    };
    const page = () => http.expectOne((request) => request.url.endsWith('/datasheets/import/data'));
    return { fixture, el, notifications, imported, confirm, page };
  }
  const later = () => new Promise((resolve) => setTimeout(resolve));

  it('writes the records under the name of each column, only the ones marked', async () => {
    const { el, imported, confirm, page, notifications } = open();
    (el.querySelectorAll('input[type="checkbox"]')[1] as HTMLInputElement).click();
    confirm();
    const request = page();
    expect(request.request.body).toEqual({ module: 'inventory', set: 'products', columns: ['sku', 'precio'], page: 1, pageSize: 500 });
    request.flush({ rows: [{ sku: 'QA-1', precio: 10 }, { sku: 'QA-2', precio: null }], total: 2, hasMore: false });
    await later();
    expect(imported).toEqual([[['datasheets.column.sku', 'datasheets.column.precio'], ['QA-1', 10], ['QA-2', null]]]);
    expect(notifications.showSuccess).toHaveBeenCalledWith('datasheets.import_done', { count: 2 });
  });

  it('says how many were left out instead of cutting in silence, and writes days as days', async () => {
    const { fixture, el, imported, confirm, page, notifications } = open();
    const select = el.querySelector('select') as HTMLSelectElement;
    select.value = 'sales.invoices';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    confirm();
    const rows = Array.from({ length: 500 }, () => ({ numero: 'QA', fecha: '2026-12-23T00:00:00.000Z' }));
    page().flush({ rows, total: 1700, hasMore: true });
    page().flush({ rows, total: 1700, hasMore: true });
    await later();
    expect(imported[0]).toHaveLength(1001);
    expect(imported[0][1]).toEqual(['QA', '2026-12-23']);
    expect(notifications.showWarning).toHaveBeenCalledWith('datasheets.import_cut', { limit: 1000, total: 1700 });
  });

  it('a refusal leaves the sheet as it was and gives the reason', async () => {
    const { imported, confirm, page, notifications } = open();
    confirm();
    page().flush({ messageKey: 'x' }, { status: 403, statusText: 'Forbidden' });
    await later();
    expect(imported).toEqual([]);
    expect(notifications.showHttpError).toHaveBeenCalledWith(expect.anything(), 'datasheets.import_failed');
  });
});
