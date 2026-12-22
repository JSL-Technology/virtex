import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import catalogue from '../../../assets/i18n/es.json';
import { AuthService } from '../../core/auth.service';
import { DocumentsService } from '../../core/documents.service';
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
    selectedId: signal(null),
    lastSale: signal(null),
    offline: signal(false),
    contingencyMissing: signal(false),
    contingencyUntil: signal<string | null>(null),
    offlinePending: signal(0),
    offlineRefused: signal(0),
    offlineNumbersLeft: signal(20),
    refreshOfflineHolding: jest.fn(),
  };

  function create() {
    TestBed.configureTestingModule({
      imports: [TerminalComponent],
      providers: [
        provideRouter([]),
        provideTranslateService(),
        { provide: TillStore, useValue: till },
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
    till.offline.set(false);
    till.contingencyMissing.set(false);
    till.contingencyUntil.set(null);
    till.offlinePending.set(0);
    till.offlineRefused.set(0);
    till.offlineNumbersLeft.set(20);
    till.refreshOfflineHolding.mockClear();
  });

  const notice = (root: HTMLElement) => root.querySelector('.notice');

  it('says nothing while all is well', () => {
    const { root } = create();
    expect(notice(root)).toBeNull();
    expect(root.textContent).toContain('En línea');
  });

  it('asks for the contingency before the money changes hands, not after', () => {
    till.offline.set(true);
    till.contingencyMissing.set(true);
    const { fixture, root } = create();
    expect(notice(root)?.textContent).toContain('no puedes cobrar');
    root.querySelector('pos-ticket-panel')?.dispatchEvent(new Event('chargeRequested'));
    fixture.detectChanges();
    expect(root.querySelector('pos-payment-dialog')).toBeNull();
    expect(root.querySelector('pos-offline-dialog')).not.toBeNull();
    // It may be back already: the till asks before it makes anyone record anything.
    expect(till.refreshOfflineHolding).toHaveBeenCalledTimes(1);
  });

  it('says whether it can go on selling without the server, and on how many receipts', () => {
    till.offline.set(true);
    const { fixture, root } = create();
    expect(notice(root)?.textContent).toContain('comprobantes reservados (20)');
    expect(notice(root)?.classList).not.toContain('notice--error');
    till.offlineNumbersLeft.set(0);
    fixture.detectChanges();
    expect(notice(root)?.textContent).toContain('no puedes cobrar hasta tener conexión');
    // Nothing to do about it from here.
    expect(root.querySelector('[data-testid="pos-offline-review"]')).toBeNull();
  });

  it('counts what waits for a person, and leads to the list with the reasons', () => {
    till.offlinePending.set(3);
    till.offlineRefused.set(2);
    const { fixture, root } = create();
    expect(notice(root)?.classList).toContain('notice--error');
    expect(notice(root)?.textContent).toContain('no aceptó: 2');
    (root.querySelector('[data-testid="pos-offline-review"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelector('pos-offline-dialog')).not.toBeNull();
  });

  it('says until when receipts go out on paper, and stops when the term is over', () => {
    till.contingencyUntil.set(new Date(Date.now() + 86_400_000).toISOString());
    expect(notice(create().root)?.textContent).toMatch(/Contingencia abierta: hasta el .+ los comprobantes salen en papel/);
    TestBed.resetTestingModule();
    till.contingencyUntil.set(new Date(Date.now() - 1000).toISOString());
    expect(notice(create().root)).toBeNull();
  });
});
