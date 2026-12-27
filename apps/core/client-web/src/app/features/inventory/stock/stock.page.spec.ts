import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { of, throwError } from 'rxjs';
import { StockPage } from './stock.page';
import { StockService } from '../data/stock.service';
import { WarehousesService } from '../../masters/data/warehouses.service';
import { NotificationService } from '../../../core/services/notification';
import { AuthService } from '../../../core/services/auth';

/** Stock on hand reads the register per warehouse; the screen only filters and pages it. */
describe('StockPage', () => {
  const row = {
    productId: 'p1', sku: 'A-1', name: 'Tornillo', warehouseId: 'w1', warehouseName: 'Principal',
    quantityOnHand: 4, quantityReserved: 3, quantityAvailable: 1, reorderLevel: 5, unitCost: 2, value: 8,
  };
  let onHand: jest.Mock;

  function create(warehouseId?: string, level?: string) {
    TestBed.configureTestingModule({
      imports: [StockPage],
      providers: [
        provideRouter([]),
        { provide: StockService, useValue: { onHand } },
        { provide: WarehousesService, useValue: { list: () => of([]) } },
        { provide: NotificationService, useValue: { httpErrorMessage: () => 'falló' } },
        { provide: AuthService, useValue: { isAuthenticated$: of(true), getPermissions$: () => of([]), hasPermissions: () => false } },
      ],
    });
    const fixture = TestBed.createComponent(StockPage);
    if (warehouseId) fixture.componentRef.setInput('warehouseId', warehouseId);
    if (level) fixture.componentRef.setInput('level', level);
    fixture.detectChanges();
    return fixture;
  }

  it('opens on the warehouse in the URL and shows its rows and value', () => {
    onHand = jest.fn().mockReturnValue(of({ items: [row], total: 1, page: 1, limit: 100, pages: 1, totalValue: 8 }));
    const page = create('w1').componentInstance;
    expect(onHand).toHaveBeenCalledWith(expect.objectContaining({ warehouseId: 'w1', page: 1 }));
    expect(page.rows()).toEqual([row]);
    expect(page.totalValue()).toBe(8);
    expect((page as unknown as { belowReorder(r: typeof row): boolean }).belowReorder(row)).toBe(true);
  });

  it('shows what is set aside and what can still be sold, the reserved figure opening who holds it (INV-07)', () => {
    onHand = jest.fn().mockReturnValue(of({ items: [row], total: 1, page: 1, limit: 100, pages: 1, totalValue: 8 }));
    create();
    // A second instance of the same screen, to read what it renders.
    const fixture = TestBed.createComponent(StockPage);
    fixture.detectChanges();
    const page = fixture.componentInstance;
    const cells = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('tbody td')).map((td) => td.textContent?.trim());
    expect(cells).toEqual(expect.arrayContaining(['3', '1']));
    const link = (fixture.nativeElement as HTMLElement).querySelector('a[href*="/inventory/reservations"]');
    expect(link?.getAttribute('href')).toContain('productId=p1');
    expect(link?.getAttribute('href')).toContain('warehouseId=w1');
    expect(page.rows()[0].quantityAvailable).toBe(1);
  });

  it('opens on what has run out when the alert leads here, counting the products the alert counts (V-34)', async () => {
    const never = { ...row, productId: 'p2', name: 'Clavo', warehouseId: null, warehouseName: null, quantityOnHand: 0, quantityReserved: 0, quantityAvailable: 0 };
    onHand = jest.fn().mockReturnValue(of({ items: [never, { ...row, quantityOnHand: 0 }, { ...row, warehouseId: 'w2', quantityOnHand: 0 }], total: 3, products: 2, page: 1, limit: 100, pages: 1, totalValue: 0 }));
    const fixture = create(undefined, 'out');
    expect(onHand).toHaveBeenLastCalledWith(expect.objectContaining({ level: 'out', includeZero: undefined }));
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('.ls__count')?.textContent).toContain('2');
    expect([...element.querySelectorAll('tbody tr:first-child td')].map((cell) => cell.textContent?.trim())).toContain('—');
    // Rows at zero are what was asked for: there is nothing to tick.
    await fixture.whenStable();
    const zero = element.querySelector<HTMLInputElement>('.checkbox-field input');
    expect([zero?.checked, zero?.disabled]).toEqual([true, true]);
  });

  it('a level it does not know is no filter', () => {
    onHand = jest.fn().mockReturnValue(of({ items: [], total: 0, products: 0, page: 1, limit: 100, pages: 1, totalValue: 0 }));
    create(undefined, 'everything');
    expect(onHand).toHaveBeenCalledWith(expect.objectContaining({ level: undefined }));
  });

  it('a new search goes back to the first page', () => {
    onHand = jest.fn().mockReturnValue(of({ items: [], total: 0, page: 1, limit: 100, pages: 0, totalValue: 0 }));
    const page = create().componentInstance;
    page.goToPage(3);
    page.onSearch('torn');
    expect(onHand).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'torn', page: 1 }));
    expect(page.empty()).toBe(true);
  });

  it('says why it could not load', () => {
    onHand = jest.fn().mockReturnValue(throwError(() => new Error('boom')));
    const page = create().componentInstance;
    expect(page['rowsRead'].error()).toBe('falló');
    expect(page['rowsRead'].loading()).toBe(false);
  });
});
