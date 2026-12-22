import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { LocaleStore } from '@virtex/shared/ui-i18n';
import catalogue from '../../../../assets/i18n/es.json';
import { AuthService } from '../../../core/auth.service';
import type { ContingencyAttestation, QueuedSale, UndeclaredContingency } from '../../../domain/offline-sale';
import { TillStore } from '../../../state/till.store';
import { OfflineDialogComponent } from './offline-dialog.component';

/** R-03 at the till: what it did without the server, why it is not taken, and the contingency behind it. */
describe('OfflineDialogComponent', () => {
  const ISSUED = '2026-12-20T14:00:00.000Z';
  const refused = (over: Partial<QueuedSale> = {}): QueuedSale =>
    ({
      key: 'k1',
      payload: { total: 118, offline: { fiscalNumber: 'B0200000049', issuedAt: ISSUED } },
      sale: {},
      errorKey: 'einvoicing.paper_document_requires_contingency',
      errorParams: { type: 'B02', electronic: 'E32', authority: 'DGII' },
      ...over,
    }) as QueuedSale;

  const till = {
    offline: signal(false),
    contingencyMissing: signal(false),
    contingencyAttestation: signal<ContingencyAttestation | null>(null),
    contingencyUndeclared: signal<UndeclaredContingency | null>(null),
    contingencyTermDays: signal<number | null>(15),
    offlineQueue: signal<QueuedSale[]>([]),
    syncing: signal(false),
    shift: signal<{ branchId: string } | null>({ branchId: 'b1' }),
    shiftBranchName: signal<string | null>('001 · Tienda Norte'),
    currency: signal('DOP'),
    refusalParams: (sale: QueuedSale) => sale.errorParams ?? {},
    errorKey: (_: unknown, fallback: string) => fallback,
    errorParams: () => ({}),
    attestContingency: jest.fn(async () => undefined),
    declareContingency: jest.fn((_: unknown) => of({ id: 'c1' })),
    syncOffline: jest.fn(),
  };
  const canDeclareContingency = signal(true);

  function create() {
    TestBed.configureTestingModule({
      imports: [OfflineDialogComponent],
      providers: [
        provideTranslateService(),
        { provide: TillStore, useValue: till },
        { provide: AuthService, useValue: { canDeclareContingency } },
      ],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', catalogue);
    translate.use('es');
    TestBed.inject(LocaleStore).setLanguage('es');
    TestBed.inject(LocaleStore).setTenantContext({
      language: 'es', locale: 'es-DO', countryCode: 'DO', timezone: 'America/Santo_Domingo', currency: 'DOP',
    } as never);
    const fixture = TestBed.createComponent(OfflineDialogComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const type = (selector: string, value: string) => {
      const field = root.querySelector(selector) as HTMLInputElement;
      field.value = value;
      field.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    const submit = () => {
      root.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
      fixture.detectChanges();
    };
    return { fixture, root, type, submit };
  }

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-21T15:00:00.000Z'), doNotFake: ['setTimeout', 'setInterval', 'queueMicrotask', 'nextTick'] });
    till.offline.set(false);
    till.contingencyMissing.set(false);
    till.contingencyAttestation.set(null);
    till.contingencyUndeclared.set(null);
    till.offlineQueue.set([]);
    canDeclareContingency.set(true);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('lists each sale with its comprobante and why the server did not take it', () => {
    till.offlineQueue.set([refused(), refused({ key: 'k2', errorKey: undefined, errorParams: undefined })]);
    const { root } = create();
    const rows = Array.from(root.querySelectorAll('tbody tr')).map((row) => row.textContent?.replace(/\s+/g, ' ').trim() ?? '');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('B0200000049');
    expect(rows[0]).toContain('un B02 solo puede emitirse durante una contingencia declarada');
    expect(rows[1]).toContain('Por enviar');
  });

  it('records, cut off, the reference of the contingency declared, and asks for it when missing', () => {
    till.offline.set(true);
    till.contingencyMissing.set(true);
    const { root, type, submit } = create();
    submit();
    expect(root.querySelector('#pos-contingency-recorded-error')?.textContent).toContain('Escribe la referencia');
    expect(till.attestContingency).not.toHaveBeenCalled();
    type('#pos-contingency-recorded', 'OV-2026-000123');
    submit();
    expect(till.attestContingency).toHaveBeenCalledWith('OV-2026-000123');
    // Nothing is registered with a server that is not there.
    expect(root.querySelector('[data-testid="pos-contingency-declare"]')).toBeNull();
  });

  it('registers it with what the till kept: its hour and its reference', () => {
    till.offlineQueue.set([refused()]);
    till.contingencyUndeclared.set({ sales: 1, since: '2026-12-20T13:30:20.000Z', reference: 'OV-2026-000123' });
    const { root, type, submit } = create();
    const day = root.querySelector('#pos-contingency-start') as HTMLSelectElement;
    expect(day.value).toBe('2026-12-20');
    // Written as every other date on the till, and no further back than a contingency lasts.
    expect(day.selectedOptions[0].textContent).toBe('20/12/2026');
    expect(day.options).toHaveLength(16);
    expect((root.querySelector('input[type="time"]') as HTMLInputElement).value).toBe('09:30');
    expect((root.querySelector('#pos-contingency-reference') as HTMLInputElement).value).toBe('OV-2026-000123');

    submit();
    expect(root.textContent).toContain('Escribe el motivo');
    expect(till.declareContingency).not.toHaveBeenCalled();

    type('#pos-contingency-reason', 'Sin internet en la tienda');
    submit();
    expect(till.declareContingency).toHaveBeenCalledWith({
      scope: 'TOTAL',
      reason: 'Sin internet en la tienda',
      authorityReference: 'OV-2026-000123',
      startedAt: '2026-12-20T13:30:20.000Z',
    });
  });

  it('refuses a start that would leave the first of the sales out', () => {
    till.offlineQueue.set([refused()]);
    till.contingencyUndeclared.set({ sales: 1, since: '2026-12-20T13:30:20.000Z', reference: null });
    const { root, type, submit } = create();
    type('#pos-contingency-reason', 'Sin internet');
    type('input[type="time"]', '09:31');
    submit();
    expect(root.querySelector('#pos-contingency-start-help')?.textContent).toContain('para cubrir la primera de estas ventas');
    expect(till.declareContingency).not.toHaveBeenCalled();
    type('input[type="time"]', '08:00');
    submit();
    expect(till.declareContingency).toHaveBeenCalledWith({ scope: 'TOTAL', reason: 'Sin internet', startedAt: '2026-12-20T12:00:00.000Z' });
  });

  it('may cover only the branch of the till, and says why the server refused', () => {
    till.declareContingency.mockReturnValueOnce(throwError(() => new Error('refused')));
    till.offlineQueue.set([refused()]);
    till.contingencyUndeclared.set({ sales: 1, since: '2026-12-20T13:30:20.000Z', reference: null });
    const { fixture, root, type, submit } = create();
    const [, onlyBranch] = Array.from(root.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    expect(onlyBranch.closest('label')?.textContent).toContain('001 · Tienda Norte');
    onlyBranch.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    type('#pos-contingency-reason', 'Sin internet');
    submit();
    expect(till.declareContingency.mock.calls[0][0]).toMatchObject({ scope: 'PARTIAL', branchIds: ['b1'] });
    expect(root.querySelector('.alert-error')?.textContent).toContain('No se pudo registrar la contingencia');
  });

  it('tells a cashier who may not register it whom to ask, and with what', () => {
    canDeclareContingency.set(false);
    till.offlineQueue.set([refused()]);
    till.contingencyUndeclared.set({ sales: 1, since: '2026-12-20T13:30:20.000Z', reference: 'OV-2026-000123' });
    const { root } = create();
    expect(root.querySelector('form')).toBeNull();
    const note = root.querySelector('.alert-warning')?.textContent ?? '';
    expect(note).toContain('Configuración › Comprobantes fiscales');
    expect(note).toContain('OV-2026-000123');
  });
});
