import { provideTranslateService } from '@ngx-translate/core';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import type { TrackingMethodValue } from '@virtex/shared/types';

import { ProductTracking, ProductTrackingService } from '../data/product-tracking.service';
import { DocumentLot, StockLotRow, StockService } from '../data/stock.service';
import { LotLinesEditorComponent } from './lot-lines-editor.component';

@Component({
  standalone: true,
  imports: [ReactiveFormsModule, LotLinesEditorComponent],
  template: `
    <vx-lot-lines
      [formControl]="lots"
      [productId]="productId()"
      [direction]="direction()"
      [quantity]="quantity()"
      [mode]="mode()"
      warehouseId="w1"
    />
  `,
})
class Host {
  readonly lots = new FormControl<DocumentLot[]>([], { nonNullable: true });
  readonly productId = signal<string | null>('p1');
  readonly direction = signal<'in' | 'out'>('in');
  readonly quantity = signal<number | null>(3);
  readonly mode = signal<'quantities' | 'identity'>('quantities');
}

const lot = (over: Partial<StockLotRow>): StockLotRow => ({
  id: 'l1',
  productId: 'p1',
  sku: null,
  productName: 'QA Jarabe',
  trackingMethod: 'LOT',
  code: 'QA-A',
  expiryDate: '2027-01-31',
  manufacturedOn: null,
  status: 'ACTIVE',
  statusReason: null,
  quantityOnHand: 4,
  daysToExpiry: 40,
  expired: false,
  createdAt: '2026-12-01T00:00:00Z',
  ...over,
});

/** The lots of one document line (V4): what it sends, and what it hides for an untracked product. */
describe('LotLinesEditorComponent', () => {
  let tracking: TrackingMethodValue;
  let available: StockLotRow[];
  const availableLots = jest.fn();

  function render(setup: (host: Host) => void = () => undefined) {
    TestBed.configureTestingModule({
      imports: [Host],
      providers: [
        provideTranslateService(),
        provideRouter([]),
        {
          provide: ProductTrackingService,
          useValue: {
            of: (productId: string): ReturnType<ProductTrackingService['of']> =>
              of<ProductTracking>({ productId, name: 'QA', trackingMethod: tracking, tracksExpiry: true }),
            forget: () => undefined,
          },
        },
        { provide: StockService, useValue: { availableLots } },
      ],
    });
    const fixture = TestBed.createComponent(Host);
    setup(fixture.componentInstance);
    fixture.detectChanges();
    const editor = fixture.debugElement.children[0].componentInstance as LotLinesEditorComponent;
    const element = fixture.debugElement.children[0].nativeElement as HTMLElement;
    return { fixture, host: fixture.componentInstance, editor, element };
  }

  beforeEach(() => {
    tracking = 'LOT';
    available = [lot({}), lot({ id: 'l2', code: 'QA-B', expiryDate: '2027-06-30', quantityOnHand: 6 })];
    availableLots.mockReset();
    availableLots.mockImplementation(() => of(available));
  });

  afterEach(() => TestBed.resetTestingModule());

  it('hides itself, and asks for no lots, for a product without tracking', () => {
    tracking = 'NONE';
    const { element, host } = render((h) => h.direction.set('out'));
    expect(element.hasAttribute('hidden')).toBe(true);
    expect(availableLots).not.toHaveBeenCalled();
    expect(host.lots.value).toEqual([]);
  });

  it('in: a new row takes what is left of the line, and the value carries code and dates in capitals', () => {
    const { editor, host, element } = render();
    expect(element.hasAttribute('hidden')).toBe(false);
    editor.addRow();
    editor.setRow(0, { code: ' qa-l-1 ', quantity: 2, expiryDate: '2027-03-01' });
    editor.addRow();
    expect(editor.rows()[1].quantity).toBe(1);
    editor.setRow(1, { code: 'qa-l-2' });
    expect(host.lots.value).toEqual([
      { code: 'QA-L-1', quantity: 2, expiryDate: '2027-03-01' },
      { code: 'QA-L-2', quantity: 1 },
    ]);
    expect(editor.mismatch()).toBe(false);
    editor.setRow(1, { quantity: 4 });
    expect(editor.mismatch()).toBe(true);
  });

  it('in, serial: each scanned serial is one unit, repeats ignored, and the missing ones counted', () => {
    tracking = 'SERIAL_NUMBER';
    const { editor, host } = render();
    editor.scan.set('imei-1\nIMEI-2, imei-1');
    editor.addScanned();
    expect(host.lots.value).toEqual([
      { code: 'IMEI-1', quantity: 1 },
      { code: 'IMEI-2', quantity: 1 },
    ]);
    expect(editor.serialMissing()).toBe(1);
  });

  it('out: nothing named means FEFO; what is taken follows the warehouse order', () => {
    const { editor, host } = render((h) => h.direction.set('out'));
    expect(availableLots).toHaveBeenCalledWith('p1', expect.objectContaining({ warehouseId: 'w1', sellableOnly: true }));
    expect(editor.automatic()).toBe(true);
    editor.setTaken(available[1], 2);
    editor.setTaken(available[0], 1);
    expect(host.lots.value).toEqual([
      { lotId: 'l1', code: 'QA-A', quantity: 1 },
      { lotId: 'l2', code: 'QA-B', quantity: 2 },
    ]);
    expect(editor.automatic()).toBe(false);
    editor.setTaken(available[1], 0);
    expect(host.lots.value).toEqual([{ lotId: 'l1', code: 'QA-A', quantity: 1 }]);
  });

  it('out: a scanned code the warehouse does not hold is reported, not added', () => {
    const { editor, host } = render((h) => h.direction.set('out'));
    editor.scan.set('qa-b, QA-NOPE');
    editor.addScanned();
    expect(host.lots.value).toEqual([{ lotId: 'l2', code: 'QA-B', quantity: 3 }]);
    expect(editor.scanProblem()).toBe('QA-NOPE');
  });

  it('identity: chooses among every lot the warehouse holds, held and expired ones included', () => {
    const { editor, host } = render((h) => h.mode.set('identity'));
    expect(availableLots).toHaveBeenCalledWith('p1', expect.objectContaining({ sellableOnly: false }));
    editor.choose('l2');
    expect(host.lots.value).toEqual([{ lotId: 'l2', code: 'QA-B', quantity: 0 }]);
    editor.choose('new');
    editor.setRow(0, { code: 'qa-nuevo', expiryDate: '2027-02-01' });
    expect(host.lots.value).toEqual([{ code: 'QA-NUEVO', quantity: 0, expiryDate: '2027-02-01' }]);
  });

  it('another product on the line drops the lots of the previous one', () => {
    const { editor, host, fixture } = render();
    editor.addRow();
    editor.setRow(0, { code: 'QA-1' });
    expect(host.lots.value).toHaveLength(1);
    host.productId.set('p2');
    fixture.detectChanges();
    expect(host.lots.value).toEqual([]);
  });

  it('writes the value it is given back as rows', () => {
    const { editor, host } = render();
    host.lots.setValue([{ lotId: 'l1', code: 'QA-A', quantity: 2 }]);
    expect(editor.rows()).toEqual([{ lotId: 'l1', code: 'QA-A', quantity: 2, expiryDate: null, manufacturedOn: null }]);
  });
});
