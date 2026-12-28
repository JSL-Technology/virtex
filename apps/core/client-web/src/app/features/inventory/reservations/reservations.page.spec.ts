import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { of, throwError } from 'rxjs';
import { StockReservationsPage } from './reservations.page';
import { StockReservationRow, StockService } from '../data/stock.service';
import { WarehousesService } from '../../masters/data/warehouses.service';
import { NotificationService } from '../../../core/services/notification';
import { anyoneWhoCan } from '../../../../testing/screen-access';

/** Who holds what (INV-07): the server lists, the screen filters, pages and links each holder. */
describe('StockReservationsPage', () => {
  const row: StockReservationRow = {
    id: 'r1', productId: 'p1', sku: 'SIL-1', productName: 'Silla', warehouseId: 'w1', warehouseName: 'Principal',
    sourceType: 'quote', sourceId: 'q1', reference: 'COT-2026-000071',
    quantity: 4, quantityOpen: 4, quantityConsumed: 0, quantityReleased: 0, quantityTransferred: 0,
    status: 'OPEN', closeReason: null, createdAt: '2026-12-01T10:00:00Z', closedAt: null,
  };
  let reservations: jest.Mock;

  function create(inputs: Record<string, string> = {}) {
    TestBed.configureTestingModule({
      imports: [StockReservationsPage, TranslateModule.forRoot()],
      providers: [
        anyoneWhoCan(),
        provideRouter([]),
        { provide: StockService, useValue: { reservations } },
        { provide: WarehousesService, useValue: { list: () => of([]) } },
        { provide: NotificationService, useValue: { httpErrorMessage: () => 'falló' } },
      ],
    });
    const fixture = TestBed.createComponent(StockReservationsPage);
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    return fixture;
  }

  it('opens on the open reservations of the product and warehouse in the URL', () => {
    reservations = jest.fn().mockReturnValue(of({ items: [row], total: 1, page: 1, limit: 100, pages: 1 }));
    const fixture = create({ productId: 'p1', warehouseId: 'w1' });
    expect(reservations).toHaveBeenCalledWith(expect.objectContaining({ status: 'OPEN', productId: 'p1', warehouseId: 'w1', page: 1 }));
    expect(fixture.componentInstance.rows()).toEqual([row]);
    expect(fixture.componentInstance.narrowed()).toBe(true);
    // The quote holding the goods opens from its row.
    const link = (fixture.nativeElement as HTMLElement).querySelector('a[href="/quotes/q1/edit"]');
    expect(link?.textContent?.trim()).toBe('COT-2026-000071');
  });

  it('opens on one document from the quote that holds it', () => {
    reservations = jest.fn().mockReturnValue(of({ items: [], total: 0, page: 1, limit: 100, pages: 0 }));
    const fixture = create({ sourceType: 'quote', sourceId: 'q1' });
    expect(reservations).toHaveBeenCalledWith(expect.objectContaining({ sourceType: 'quote', sourceId: 'q1' }));
    expect(fixture.componentInstance.empty()).toBe(true);
  });

  it('the history is one filter away, and a new filter goes back to the first page', () => {
    reservations = jest.fn().mockReturnValue(of({ items: [], total: 0, page: 1, limit: 100, pages: 0 }));
    const page = create().componentInstance;
    page.goToPage(3);
    page.status.set('ALL');
    page.applyFilters();
    expect(reservations).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'ALL', page: 1 }));
  });

  it('links an invoice to its screen, and a holder it has none for to nothing', () => {
    const held = [{ ...row, sourceType: 'invoice', sourceId: 'i1', reference: 'B01-1' }, { ...row, id: 'r2', sourceType: 'production_order', reference: 'OP-1' }];
    reservations = jest.fn().mockReturnValue(of({ items: held, total: 2, page: 1, limit: 100, pages: 1 }));
    const element: HTMLElement = create().nativeElement;
    expect(element.querySelector('a[href="/invoices/i1"]')?.textContent?.trim()).toBe('B01-1');
    const loose = [...element.querySelectorAll('td a')].find((link) => link.textContent?.trim() === 'OP-1');
    expect(loose?.getAttribute('href')).toBeNull();
  });

  it('says why it could not load', () => {
    reservations = jest.fn().mockReturnValue(throwError(() => new Error('boom')));
    const page = create().componentInstance;
    expect(page['rowsRead'].error()).toBe('falló');
    expect(page['rowsRead'].loading()).toBe(false);
  });
});
