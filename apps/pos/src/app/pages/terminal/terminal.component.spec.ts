import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import catalogue from '../../../assets/i18n/es.json';
import { AuthService } from '../../core/auth.service';
import { DocumentsService } from '../../core/documents.service';
import type { OfflineOutlook } from '../../domain/offline-sale';
import { OfflineTillStore } from '../../state/offline-till.store';
import { TillStore } from '../../state/till.store';
import { TerminalComponent } from './terminal.component';

/** What the till says of selling without the server, on any screen, and where it leads. */
describe('TerminalComponent, cut off from the server', () => {
  const till = {
    init: jest.fn(),
    context: signal(null),
    currency: signal('DOP'),
    terminalId: signal('main'),
    shift: signal({ id: 's1', salesCount: 0, salesTotal: 0 }),
    shiftReady: signal(true),
    shiftLoading: signal(false),
    shiftBranchName: signal(null),
    canSell: signal(true),
    lines: signal([{ productId: 'p1' }]),
    pricedLines: signal([]),
    totals: signal({ gross: 0, discount: 0, subtotal: 0, tax: 0, total: 0, units: 0, rate: null }),
    shiftIsMine: signal(true),
    discountsOffered: signal(false),
    discountPastLimit: signal(null),
    serialPending: signal(null),
    weighPending: signal(null),
    selectedId: signal(null),
    lastSale: signal(null),
  };
  const onPaper: OfflineOutlook = { route: 'PAPER', count: 20, refusal: null };
  const offline = {
    offline: signal(false),
    outlook: signal<OfflineOutlook>(onPaper),
    signsUntil: signal<string | null>(null),
    contingencyMissing: signal(false),
    contingencyUntil: signal<string | null>(null),
    pending: signal(0),
    refused: signal(0),
    duplicates: signal<unknown[]>([]),
    refreshHolding: jest.fn(async () => undefined),
    tick: jest.fn(),
  };

  function create() {
    TestBed.configureTestingModule({
      imports: [TerminalComponent],
      providers: [
        provideRouter([]),
        provideTranslateService(),
        { provide: TillStore, useValue: till },
        { provide: OfflineTillStore, useValue: offline },
        { provide: AuthService, useValue: { user: signal(null), displayName: signal('Ana') } },
        { provide: DocumentsService, useValue: {} },
      ],
    });
    // The bar and the notice are what is under test; the panels and dialogs have their own.
    TestBed.overrideComponent(TerminalComponent, {
      set: { imports: [TranslateModule, ...FORMAT_PIPES], schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', catalogue);
    translate.use('es');
    const fixture = TestBed.createComponent(TerminalComponent);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  beforeEach(() => {
    offline.offline.set(false);
    offline.contingencyMissing.set(false);
    offline.contingencyUntil.set(null);
    offline.pending.set(0);
    offline.refused.set(0);
    offline.outlook.set(onPaper);
    offline.signsUntil.set(null);
    offline.duplicates.set([]);
    offline.refreshHolding.mockClear();
  });

  const notice = (root: HTMLElement) => root.querySelector('.notice');

  it('says nothing while all is well', () => {
    const { root } = create();
    expect(notice(root)).toBeNull();
    expect(root.textContent).toContain('En línea');
  });

  it('asks for the contingency before the money changes hands, not after', () => {
    offline.offline.set(true);
    offline.contingencyMissing.set(true);
    const { fixture, root } = create();
    expect(notice(root)?.textContent).toContain('no puedes cobrar');
    root.querySelector('pos-ticket-panel')?.dispatchEvent(new Event('chargeRequested'));
    fixture.detectChanges();
    expect(root.querySelector('pos-payment-dialog')).toBeNull();
    expect(root.querySelector('pos-offline-dialog')).not.toBeNull();
    // It may be back already: the till asks before it makes anyone record anything.
    expect(offline.refreshHolding).toHaveBeenCalledTimes(1);
  });

  it('says whether it can go on selling without the server, and on how many receipts', () => {
    offline.offline.set(true);
    const { fixture, root } = create();
    expect(notice(root)?.textContent).toContain('comprobantes reservados (20)');
    expect(notice(root)?.classList).not.toContain('notice--error');
    offline.outlook.set({ route: null, count: 0, refusal: 'pos.offline_sale.no_numbers' });
    fixture.detectChanges();
    expect(notice(root)?.textContent).toContain('no puedes cobrar hasta tener conexión');
    // Nothing to do about it from here.
    expect(root.querySelector('[data-testid="pos-offline-review"]')).toBeNull();
  });

  it('counts what waits for a person, and leads to the list with the reasons', () => {
    offline.pending.set(3);
    offline.refused.set(2);
    const { fixture, root } = create();
    expect(notice(root)?.classList).toContain('notice--error');
    expect(notice(root)?.textContent).toContain('no aceptó: 2');
    (root.querySelector('[data-testid="pos-offline-review"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelector('pos-offline-dialog')).not.toBeNull();
  });

  it('says until when receipts go out on paper, and stops when the term is over', () => {
    offline.contingencyUntil.set(new Date(Date.now() + 86_400_000).toISOString());
    expect(notice(create().root)?.textContent).toMatch(/Contingencia abierta: hasta el .+ los comprobantes salen en papel/);
    TestBed.resetTestingModule();
    offline.contingencyUntil.set(new Date(Date.now() - 1000).toISOString());
    expect(notice(create().root)).toBeNull();
  });

  it('says until when it issues electronic documents by itself, and on how many', () => {
    offline.offline.set(true);
    offline.outlook.set({ route: 'ELECTRONIC', count: 98, refusal: null });
    offline.signsUntil.set('2026-12-24T18:30:00.000Z');
    const { root } = create();
    expect(notice(root)?.textContent).toMatch(/hasta el .*2026.* puedes seguir cobrando con comprobantes electrónicos \(quedan 98\)/);
    expect(notice(root)?.classList).not.toContain('notice--error');
  });

  it('asks a person to undo a purchase recorded twice', () => {
    offline.duplicates.set([{}]);
    const { fixture, root } = create();
    expect(notice(root)?.textContent).toContain('Compras registradas dos veces: 1');
    (root.querySelector('[data-testid="pos-offline-review"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelector('pos-offline-dialog')).not.toBeNull();
  });

  it('has the browser ask before the page is closed while it is all there is', () => {
    create();
    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);
    offline.offline.set(true);
    expect(leave()).toBe(true);
  });
});
