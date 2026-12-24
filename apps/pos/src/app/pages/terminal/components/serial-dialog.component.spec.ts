import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { provideTranslateService } from '@ngx-translate/core';
import { VirtexTranslateStore } from '@virtex/shared/ui-i18n';
import { AuthService } from '../../../core/auth.service';
import type { CatalogueItem } from '../../../core/pos-api.service';
import { ToastService } from '../../../core/toast.service';
import { saleItems } from '../../../domain/sale-items';
import { TillStore } from '../../../state/till.store';
import { SerialDialogComponent } from './serial-dialog.component';

/** Selling a unit tracked by serial number (V4): the till asks for each unit's serial. */
describe('SerialDialogComponent', () => {
  const phone: CatalogueItem = {
    id: 'ph',
    name: 'Teléfono QA',
    sku: 'TEL',
    barcode: '7460001',
    price: 12000,
    taxRate: 0.18,
    kind: 'GOOD',
    stock: 3,
    unitOfMeasure: 'UND',
    imageUrl: null,
    categoryId: null,
    categoryName: null,
    trackingMethod: 'SERIAL_NUMBER',
  };
  const auth = {
    user: signal({ id: 'u1', email: 'qa-cajero@example.test', permissions: [] }),
    canOperate: signal(true),
    canSupervise: signal(false),
  };
  const toast = { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() };

  function open() {
    localStorage.clear();
    TestBed.configureTestingModule({
      imports: [SerialDialogComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideTranslateService(),
        { provide: VirtexTranslateStore, useValue: { canWord: () => true } },
        { provide: AuthService, useValue: auth },
        { provide: ToastService, useValue: toast },
      ],
    });
    const till = TestBed.inject(TillStore);
    till.context.set({
      organization: { legalName: 'QA Celulares', taxId: '131-12345-6', country: 'DO' },
      currency: 'DOP',
      standardTaxRate: 0.18,
      taxRequiresConfiguration: false,
      cashierDiscountLimitBps: 1000,
    });
    till.catalogue.set([phone]);
    // Adding a serial product does not add it: the till asks for the serial first.
    expect(till.add(phone)).toBe(true);
    expect(till.lines()).toEqual([]);
    expect(till.serialPending()).toBe(phone);
    const fixture = TestBed.createComponent(SerialDialogComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const find = (id: string) => root.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
    const scan = (value: string) => {
      const input = find('pos-serial-input') as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      fixture.detectChanges();
    };
    return { till, fixture, find, scan };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('names the product and adds one unit with the serial scanned', () => {
    const { till, find, scan } = open();
    expect(find('pos-serial-product')?.textContent).toContain('Teléfono QA');
    scan('  imei-0001 ');
    expect(till.lines()).toHaveLength(1);
    expect(till.lines()[0]).toMatchObject({ quantity: 1, serials: ['IMEI-0001'] });
    expect(till.serialPending()).toBeNull();
  });

  it('refuses a serial already on the ticket, and keeps asking', () => {
    const { till, fixture, find, scan } = open();
    scan('IMEI-0001');
    // "+" on the line asks for the next unit's serial.
    till.increment('ph', 1);
    expect(till.serialPending()).toBe(phone);
    fixture.detectChanges();
    scan('imei-0001');
    expect(find('pos-serial-repeated')).not.toBeNull();
    expect((find('pos-serial-add') as HTMLButtonElement).disabled).toBe(true);
    expect(till.lines()[0].serials).toEqual(['IMEI-0001']);
    expect(till.serialPending()).toBe(phone);
    scan('IMEI-0002');
    expect(till.lines()[0]).toMatchObject({ quantity: 2, serials: ['IMEI-0001', 'IMEI-0002'] });
  });

  it('cancelling adds nothing', () => {
    const { till } = open();
    till.cancelSerial();
    expect(till.serialPending()).toBeNull();
    expect(till.lines()).toEqual([]);
  });

  it('a sale sends each serial as a lot of one unit', () => {
    const { till, scan } = open();
    scan('IMEI-0001');
    till.increment('ph', 1);
    scan('IMEI-0002');
    const items = saleItems(till.pricedLines());
    expect(items[0].lots).toEqual([
      { code: 'IMEI-0001', quantity: 1 },
      { code: 'IMEI-0002', quantity: 1 },
    ]);
  });
});
