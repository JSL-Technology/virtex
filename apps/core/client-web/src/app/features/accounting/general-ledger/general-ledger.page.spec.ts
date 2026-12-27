import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { StatementExportService } from '../../../core/export/statement-export.service';
import { accountChoice, provideChoices } from '../../../../testing/choices';
import { GeneralLedgerPage } from './general-ledger.page';

/**
 * The general ledger chooses its own account (QA A-13): opened from the menu it said "no account
 * was specified" and offered no way to specify one; and «Exportar» did nothing.
 */
describe('GeneralLedgerPage', () => {
  let http: HttpTestingController;
  // Asynchronous: an export in the books language loads that language's words first.
  const exporter = { exportGeneralLedger: jest.fn().mockResolvedValue(undefined) };

  function create(accountId: string | null, query: Record<string, string> = {}) {
    TestBed.configureTestingModule({
      imports: [GeneralLedgerPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap(accountId ? { accountId } : {}), queryParamMap: convertToParamMap(query) } },
        },
        { provide: StatementExportService, useValue: exporter },
        provideChoices({ accounts: [accountChoice('acc-1', { code: '1101', name: { es: 'Caja' } })] }),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(GeneralLedgerPage);
    fixture.detectChanges();
    return fixture;
  }

  const ledger = {
    initialBalance: 100,
    finalBalance: 150,
    account: { id: 'acc-1', code: '1101', name: 'Caja' },
    lines: [{ id: 'l1', date: '2026-09-02', reference: 'AS-1', description: 'Cobro', debit: 50, credit: null, balance: 150 }],
  };

  afterEach(() => {
    http.verify();
    jest.clearAllMocks();
  });

  it('opens on the account and period the trial balance links to (QA R3-B02)', async () => {
    const fixture = create(null, { accountId: 'acc-1', from: '2026-01-01', to: '2026-03-31' });
    const req = http.expectOne((r) => r.url.endsWith('/general-ledger'));
    expect(req.request.params.get('accountId')).toBe('acc-1');
    expect(JSON.stringify(req.request.params.keys().map((k) => req.request.params.get(k)))).toContain('2026-01-01');
    expect(JSON.stringify(req.request.params.keys().map((k) => req.request.params.get(k)))).toContain('2026-03-31');
    req.flush(ledger);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('opened from the menu, asks for an account instead of failing', () => {
    const fixture = create(null);
    http.expectNone((r) => r.url.includes('/general-ledger'));
    expect(fixture.componentInstance.error()).toBeNull();
    expect(fixture.componentInstance.loading()).toBe(false);
  });

  it('loads the ledger of the account chosen in the selector, and exports it', () => {
    const fixture = create(null);
    const page = fixture.componentInstance;

    page.selectAccount('acc-1');
    const req = http.expectOne((r) => r.url.endsWith('/general-ledger'));
    expect(req.request.params.get('accountId')).toBe('acc-1');
    req.flush(ledger);

    expect(page.ledgerLines()).toHaveLength(1);
    page.export();
    // In the language this person exports in — their own until they choose another.
    expect(exporter.exportGeneralLedger).toHaveBeenCalledWith(ledger, page.startDate, page.endDate, 'reader');
  });

  it('still opens straight on an account linked from the chart of accounts', async () => {
    const fixture = create('acc-1');
    http.expectOne((r) => r.url.endsWith('/general-ledger') && r.params.get('accountId') === 'acc-1').flush(ledger);
    fixture.detectChanges();
    await fixture.whenStable();
    // The selector names the account it was opened on.
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('vx-select input')?.value).toBe('1101 — Caja');
  });
});
