import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import catalogue from '../../../../assets/i18n/es.json';
import { AuthService } from '../../../core/auth.service';
import { OfflineTillStore } from '../../../state/offline-till.store';
import { TillStore } from '../../../state/till.store';
import { TicketPanelComponent } from './ticket-panel.component';

/** R-05: cut off, a buyer's tax ID is answered as it is given, not when the money is on the counter. */
describe('TicketPanelComponent, with a buyer’s tax ID and no server', () => {
  const customerTaxId = signal('');
  const till = {
    shift: signal({ id: 's1', status: 'OPEN' }), shiftReady: signal(true), shiftLoading: signal(false), lines: signal([]), selectedId: signal(null),
    customer: signal(''), customerTaxId, buyerTaxIdAccepted: signal(true), parked: signal([]), currency: signal('DOP'),
    standardRate: signal(0.18), totals: signal({ gross: 0, discount: 0, subtotal: 0, tax: 0, total: 0, units: 0, rate: null }),
    discountsOffered: signal(false), discountPastLimit: signal(null), ticketDiscount: signal(null), receiptBlocked: signal(null), canSell: signal(true), charging: signal(false),
    context: signal(null), branches: signal([]), branchId: signal(null), taxNeedsConfiguration: signal(false), shiftError: signal(null), shiftIsForeign: signal(false),
  };
  const offline = { offline: signal(false), buyerOutlook: signal<{ refusal: string | null }>({ refusal: null }) };

  it('says it cannot issue their document, tied to the field, and only while that is so', () => {
    TestBed.configureTestingModule({
      imports: [TicketPanelComponent],
      providers: [
        provideTranslateService(),
        { provide: TillStore, useValue: till },
        { provide: OfflineTillStore, useValue: offline },
        { provide: AuthService, useValue: { canSupervise: signal(true) } },
      ],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', catalogue);
    translate.use('es');
    const fixture = TestBed.createComponent(TicketPanelComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const error = () => root.querySelector('#pos-customer-tax-id-error');
    const field = () => root.querySelector('[data-testid="pos-customer-tax-id"]');

    offline.offline.set(true);
    offline.buyerOutlook.set({ refusal: 'pos.offline_sale.no_taxpayer_numbers' });
    fixture.detectChanges();
    expect(error()).toBeNull();

    customerTaxId.set('101123451');
    fixture.detectChanges();
    expect(error()?.textContent).toContain('esta venta necesita conexión');
    expect(field()?.getAttribute('aria-describedby')).toBe('pos-customer-tax-id-error');
    expect(field()?.getAttribute('aria-invalid')).toBe('true');

    offline.buyerOutlook.set({ refusal: null });
    fixture.detectChanges();
    expect(error()).toBeNull();
    expect(field()?.hasAttribute('aria-describedby')).toBe(false);
  });
});
