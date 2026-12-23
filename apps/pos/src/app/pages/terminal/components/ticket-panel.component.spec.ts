import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import catalogue from '../../../../assets/i18n/es.json';
import { AuthService } from '../../../core/auth.service';
import { PosApiService } from '../../../core/pos-api.service';
import { OfflineTillStore } from '../../../state/offline-till.store';
import { TillStore } from '../../../state/till.store';
import { TicketPanelComponent } from './ticket-panel.component';

/** R-05: cut off, a buyer's tax ID is answered as it is given, not when the money is on the counter. */
describe('TicketPanelComponent, with a buyer’s tax ID and no server', () => {
  const customerTaxId = signal('');
  const till = {
    shift: signal({ id: 's1', status: 'OPEN' }), shiftReady: signal(true), shiftLoading: signal(false), lines: signal([]), selectedId: signal(null),
    customer: signal(''), customerTaxId, buyerTaxIdAccepted: signal(true), parked: signal([]), currency: signal('DOP'),
    standardRate: signal(0.18), totals: signal({ subtotal: 0, tax: 0, total: 0, units: 0 }), canSell: signal(true), charging: signal(false),
    context: signal({ organization: { country: 'DO' } }), branches: signal([]), branchId: signal(null), taxNeedsConfiguration: signal(false), shiftError: signal(null), shiftIsForeign: signal(false),
  };
  const offline = { offline: signal(false), buyerOutlook: signal<{ refusal: string | null }>({ refusal: null }), buyerState: () => null };
  const api = { taxpayer: jest.fn() };

  const mount = () => {
    TestBed.configureTestingModule({
      imports: [TicketPanelComponent],
      providers: [
        provideTranslateService(),
        { provide: TillStore, useValue: till },
        { provide: OfflineTillStore, useValue: offline },
        { provide: AuthService, useValue: { canSupervise: signal(true) } },
        { provide: PosApiService, useValue: api },
      ],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', catalogue);
    translate.use('es');
    const fixture = TestBed.createComponent(TicketPanelComponent);
    fixture.detectChanges();
    return fixture;
  };

  it('says it cannot issue their document, tied to the field, and only while that is so', () => {
    const fixture = mount();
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

  it('writes the registered name of who gave the number, and never over one the cashier wrote', () => {
    jest.useFakeTimers();
    offline.offline.set(false);
    till.customer.set('');
    customerTaxId.set('');
    const fixture = mount();
    const give = (taxId: string, legalName: string) => {
      api.taxpayer.mockReturnValue(of({ outcome: 'REGISTERED', taxId, taxpayer: { status: 'ACTIVE', legalName }, source: { authority: 'DGII', publishedOn: '2026-12-22' } }));
      customerTaxId.set(taxId);
      fixture.detectChanges();
      jest.advanceTimersByTime(400);
      fixture.detectChanges();
    };
    give('199000013', 'QA-FERRETERÍA, SRL');
    expect(till.customer()).toBe('QA-FERRETERÍA, SRL');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Activo en el registro de DGII');
    give('199000021', 'QA-PANADERÍA, SRL');
    expect(till.customer()).toBe('QA-PANADERÍA, SRL');

    till.customer.set('Doña Ana');
    give('199000013', 'QA-FERRETERÍA, SRL');
    expect(till.customer()).toBe('Doña Ana');
    jest.useRealTimers();
  });
});
