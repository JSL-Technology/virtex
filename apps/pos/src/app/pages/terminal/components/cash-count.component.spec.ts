import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { provideTranslateService } from '@ngx-translate/core';
import { VirtexTranslateStore } from '@virtex/shared/ui-i18n';
import { AuthService } from '../../../core/auth.service';
import { ToastService } from '../../../core/toast.service';
import type { PosShift, ShiftReport } from '../../../core/pos-api.service';
import { TillStore } from '../../../state/till.store';
import { CashCount, CashCountComponent } from './cash-count.component';
import { ShiftDialogComponent } from './shift-dialog.component';
import { OpeningCountDialogComponent } from './opening-count-dialog.component';

/** The drawer counted note by note and coin by coin (doc 15, V5). */
describe('the drawer counted by denomination (V5)', () => {
  const auth = {
    user: signal({ id: 'cashier-1', email: 'qa-cajero@example.test', permissions: [] }),
    canOperate: signal(true),
    canSupervise: signal(false),
  };
  const toast = { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() };

  function setUp(currency = 'DOP', requireCount = false) {
    localStorage.clear();
    TestBed.configureTestingModule({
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
      organization: { legalName: 'QA Colmado', taxId: '131-12345-6', country: 'DO' },
      currency,
      standardTaxRate: 0.18,
      taxRequiresConfiguration: false,
      cashierDiscountLimitBps: 0,
      requireCashCountByDenomination: requireCount,
    });
    return { till, http: TestBed.inject(HttpTestingController) };
  }

  const type = (root: HTMLElement, id: string, value: string) => {
    const input = root.querySelector(`[data-testid="${id}"]`) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };

  afterEach(() => TestBed.resetTestingModule());

  it('lists the currency\'s notes then coins, largest first', () => {
    setUp('DOP');
    const fixture = TestBed.createComponent(CashCountComponent);
    fixture.componentRef.setInput('currency', 'DOP');
    fixture.detectChanges();
    const ids = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('input')).map((i) => i.getAttribute('data-testid'));
    expect(ids[0]).toBe('pos-count-NOTE-2000');
    expect(ids).toContain('pos-count-NOTE-20');
    expect(ids.at(-1)).toBe('pos-count-COIN-1');
  });

  it('adds the count exactly, and reports only the lines with a quantity', () => {
    setUp('USD');
    const fixture = TestBed.createComponent(CashCountComponent);
    fixture.componentRef.setInput('currency', 'USD');
    const seen: CashCount[] = [];
    fixture.componentInstance.changed.subscribe((count) => seen.push(count));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    type(root, 'pos-count-NOTE-20', '2');
    type(root, 'pos-count-COIN-0_1', '3');
    type(root, 'pos-count-NOTE-5', '0');
    fixture.detectChanges();
    expect(seen.at(-1)).toEqual({
      lines: [
        { value: 20, form: 'NOTE', quantity: 2 },
        { value: 0.1, form: 'COIN', quantity: 3 },
      ],
      total: 40.3,
    });
    expect(root.querySelector('[data-testid="pos-count-total"]')?.textContent).toContain('40.30');
  });

  it('the opening float: confirming hands the count back', () => {
    setUp('DOP');
    const fixture = TestBed.createComponent(OpeningCountDialogComponent);
    const confirmed: CashCount[] = [];
    fixture.componentInstance.confirmed.subscribe((count) => confirmed.push(count));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const confirm = root.querySelector('[data-testid="pos-opening-count-confirm"]') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    type(root, 'pos-count-NOTE-1000', '1');
    type(root, 'pos-count-COIN-25', '4');
    fixture.detectChanges();
    expect(confirm.disabled).toBe(false);
    confirm.click();
    expect(confirmed).toEqual([{ lines: [{ value: 1000, form: 'NOTE', quantity: 1 }, { value: 25, form: 'COIN', quantity: 4 }], total: 1100 }]);
  });

  describe('closing the shift', () => {
    const shift: PosShift = {
      id: 'shift-1',
      terminalId: 'main',
      userId: 'cashier-1',
      status: 'OPEN',
      openingBalance: 1000,
      salesTotal: 500,
      salesCount: 2,
      cashSalesTotal: 500,
      openedAt: '2026-12-20T12:00:00Z',
    };
    const report: ShiftReport = {
      shift,
      salesCount: 2,
      subtotal: 423.73,
      tax: 76.27,
      total: 500,
      byMethod: { cash: 500, card: 0, transfer: 0, other: 0 },
      itemsSold: 2,
      averageTicket: 250,
      voidedCount: 0,
      voidedTotal: 0,
      expectedCash: 1500,
      topProducts: [],
      cashCounts: { opening: [{ value: 1000, form: 'NOTE', quantity: 1 }], closing: [] },
    };

    function openDialog(requireCount: boolean) {
      const { till, http } = setUp('DOP', requireCount);
      till.shift.set(shift);
      const fixture = TestBed.createComponent(ShiftDialogComponent);
      fixture.detectChanges();
      http.expectOne((req) => req.url.endsWith('/shifts/shift-1/report')).flush(report);
      fixture.detectChanges();
      return { fixture, http, root: fixture.nativeElement as HTMLElement };
    }

    it('when the company requires it, the cash is counted note by note and sent with the close', () => {
      const { fixture, http, root } = openDialog(true);
      expect(root.querySelector('[data-testid="pos-counted-cash"]')).toBeNull();
      expect(root.querySelector('[data-testid="pos-count-by-total"]')).toBeNull();
      expect(root.querySelector('[data-testid="pos-report-count-opening"]')?.textContent).toContain('1 ×');
      const confirm = () => root.querySelector('[data-testid="pos-confirm-close"]') as HTMLButtonElement;
      expect(confirm().disabled).toBe(true);
      type(root, 'pos-count-NOTE-1000', '1');
      type(root, 'pos-count-NOTE-500', '1');
      fixture.detectChanges();
      expect(confirm().disabled).toBe(false);
      confirm().click();
      const close = http.expectOne((req) => req.url.endsWith('/shifts/shift-1/close'));
      expect(close.request.body).toEqual({
        closingBalance: 1500,
        closingCount: [
          { value: 1000, form: 'NOTE', quantity: 1 },
          { value: 500, form: 'NOTE', quantity: 1 },
        ],
      });
    });

    it('another cashier\'s shift: the dialog says whose it is and asks the server for nothing', () => {
      const { till, http } = setUp('DOP', false);
      till.shift.set({ ...shift, userId: 'cashier-2' });
      const fixture = TestBed.createComponent(ShiftDialogComponent);
      fixture.detectChanges();
      http.expectNone((req) => req.url.endsWith('/report'));
      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelector('[data-testid="pos-report-unavailable"]')?.textContent).toContain('pos.shift_belongs_to_another_cashier');
      expect(root.querySelector('[data-testid="pos-confirm-close"]')).toBeNull();
    });

    it('otherwise the cashier chooses: the total alone, or the count', () => {
      const { fixture, http, root } = openDialog(false);
      expect(root.querySelector('[data-testid="pos-counted-cash"]')).not.toBeNull();
      (root.querySelector('[data-testid="pos-count-by-denomination"]') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(root.querySelector('[data-testid="pos-counted-cash"]')).toBeNull();
      (root.querySelector('[data-testid="pos-count-by-total"]') as HTMLButtonElement).click();
      fixture.detectChanges();
      type(root, 'pos-counted-cash', '1500');
      fixture.detectChanges();
      (root.querySelector('[data-testid="pos-confirm-close"]') as HTMLButtonElement).click();
      const close = http.expectOne((req) => req.url.endsWith('/shifts/shift-1/close'));
      expect(close.request.body).toEqual({ closingBalance: 1500 });
    });
  });
});
