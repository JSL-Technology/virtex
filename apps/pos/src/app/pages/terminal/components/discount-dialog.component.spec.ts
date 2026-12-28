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
import { TillStore } from '../../../state/till.store';
import { DiscountDialogComponent, DiscountTarget } from './discount-dialog.component';

/** Granting a discount at the till (audit 2026-11-07, INV-04): what it takes off, and who may grant it. */
describe('DiscountDialogComponent', () => {
  const coffee: CatalogueItem = {
    id: 'p1',
    name: 'Café',
    sku: 'CAF',
    barcode: '746',
    price: 150,
    taxRate: 0.18,
    kind: 'GOOD',
    stock: 5,
    unitOfMeasure: 'UND',
    imageUrl: null,
    categoryId: null,
    categoryName: null,
  };
  const supervisor = signal(false);
  const auth = {
    user: signal({ id: 'u1', email: 'qa-cajero@example.test', permissions: [] }),
    canOperate: signal(true),
    canSupervise: supervisor,
  };
  const toast = { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() };

  /** The dialog as the terminal opens it; `before` sets the ticket up first (a discount already on it). */
  function open(target: DiscountTarget, limitBps = 1000, before: (till: TillStore) => void = () => undefined) {
    localStorage.clear();
    TestBed.configureTestingModule({
      imports: [DiscountDialogComponent],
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
      currency: 'DOP',
      standardTaxRate: 0.18,
      taxRequiresConfiguration: false,
      cashierDiscountLimitBps: limitBps,
    });
    till.add(coffee, 2);
    before(till);
    const fixture = TestBed.createComponent(DiscountDialogComponent);
    fixture.componentRef.setInput('target', target);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const closed = jest.fn();
    fixture.componentInstance.closed.subscribe(closed);
    const find = (id: string) => root.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
    const type = (value: string) => {
      const input = find('pos-discount-value') as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    const click = (id: string) => {
      (find(id) as HTMLButtonElement).click();
      fixture.detectChanges();
    };
    return { till, fixture, root, closed, find, type, click };
  }

  afterEach(() => {
    TestBed.resetTestingModule();
    supervisor.set(false);
    jest.clearAllMocks();
  });

  it('shows what a line’s discount takes off and what is left, and applies it', () => {
    const { till, find, type, click, closed } = open({ kind: 'line', productId: 'p1' });
    expect(find('pos-discount-target')?.textContent).toContain('pos.discount.on_line');
    type('10');
    expect(find('pos-discount-off')?.textContent).toContain('30');
    expect(find('pos-discount-refused')).toBeNull();
    // What a cashier grants, said before they apply it.
    expect(find('pos-discount-hint')?.textContent).toContain('pos.discount.cashier_limit');
    click('pos-discount-apply');
    expect(till.lines()[0].discount).toEqual({ kind: 'percent', value: 10 });
    expect(till.totals()).toMatchObject({ gross: 300, discount: 30, subtotal: 270 });
    expect(closed).toHaveBeenCalled();
  });

  it('past the cashier’s limit it says a supervisor grants it, and does not apply it', () => {
    const { till, find, type, closed } = open({ kind: 'line', productId: 'p1' }, 500);
    type('10');
    expect(find('pos-discount-refused')?.textContent).toContain('pos.discount_needs_supervisor');
    expect((find('pos-discount-apply') as HTMLButtonElement).disabled).toBe(true);
    expect(till.lines()[0].discount).toBeUndefined();
    expect(closed).not.toHaveBeenCalled();
  });

  it('a supervisor grants it, told it is past what a cashier grants', () => {
    supervisor.set(true);
    const { till, find, type, click } = open({ kind: 'line', productId: 'p1' }, 500);
    type('10');
    expect(find('pos-discount-refused')).toBeNull();
    expect(find('pos-discount-hint')?.textContent).toContain('pos.discount.supervisor_grants');
    click('pos-discount-apply');
    expect(till.lines()[0].discount).toEqual({ kind: 'percent', value: 10 });
  });

  it('an amount is never more than the line, and switching the kind forgets what was typed', () => {
    const { find, type, click } = open({ kind: 'line', productId: 'p1' }, 10_000);
    type('10');
    click('pos-discount-kind-amount');
    expect((find('pos-discount-value') as HTMLInputElement).value).toBe('');
    type('400');
    expect(find('pos-discount-refused')?.textContent).toContain('pos.discount.amount_too_high');
    expect((find('pos-discount-apply') as HTMLButtonElement).disabled).toBe(true);
  });

  it('the ticket’s discount opens as granted and can be taken off', () => {
    const { till, find, click, closed } = open({ kind: 'ticket' }, 10_000, (ticket) =>
      ticket.setTicketDiscount({ kind: 'amount', value: 12 }),
    );
    expect((find('pos-discount-value') as HTMLInputElement).value).toBe('12');
    expect(find('pos-discount-kind-amount')?.getAttribute('aria-checked')).toBe('true');
    expect(find('pos-discount-target')?.textContent).toContain('pos.discount.on_ticket');
    click('pos-discount-remove');
    expect(till.ticketDiscount()).toBeNull();
    expect(closed).toHaveBeenCalled();
  });
});
