import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { NotificationService } from '../../../core/services/notification';
import { LedgerDiagnostics, LedgerDiagnosticsService } from '../data/ledger-diagnostics.service';
import { LedgerDiagnosticsPage } from './ledger-diagnostics.page';

describe('LedgerDiagnosticsPage', () => {
  const found: LedgerDiagnostics = {
    asOf: '2026-12-21',
    currencyCode: 'DOP',
    findings: [
      {
        kind: 'ACCRUAL_NOT_REVERSED',
        count: 140,
        items: [{ subject: { type: 'JOURNAL_ENTRY', id: 'je-1', label: 'GEN-2026-000004' }, date: '2026-04-30', amount: 900, count: null, reason: { messageKey: 'x.reconciled', params: {} } }],
      },
      {
        kind: 'CONTROL_LINES_WITHOUT_PARTY',
        count: 1,
        items: [{ subject: { type: 'ACCOUNT', id: 'a-1', label: '1201' }, date: '2026-05-10', amount: 50000, count: 3, reason: null }],
      },
    ],
  };

  function create(run: () => unknown) {
    TestBed.configureTestingModule({
      imports: [LedgerDiagnosticsPage],
      providers: [
        provideRouter([]),
        { provide: LedgerDiagnosticsService, useValue: { run } },
        { provide: NotificationService, useValue: { httpErrorMessage: () => 'no se pudo' } },
      ],
    });
    const fixture = TestBed.createComponent(LedgerDiagnosticsPage);
    fixture.detectChanges();
    return fixture;
  }

  it('lists what there is to correct, each opening where it is corrected', () => {
    const fixture = create(() => of(found));
    const links = [...fixture.nativeElement.querySelectorAll('tbody a')].map((a: HTMLAnchorElement) => a.getAttribute('href'));
    expect(links[0]).toMatch(/\/accounting\/journal-entries\/je-1\/edit$/);
    expect(links[1]).toMatch(/\/accounting\/general-ledger\/a-1$/);
    expect(fixture.nativeElement.textContent).toContain('x.reconciled');
    expect(fixture.componentInstance.count()).toBe(141);
  });

  it('says so when there is nothing to correct', () => {
    expect(create(() => of({ ...found, findings: [] })).componentInstance.empty()).toBe(true);
  });

  it('a failure is not «nothing to correct»', () => {
    const page = create(() => throwError(() => new Error('x'))).componentInstance;
    expect(page.error()).toBe('no se pudo');
    expect(page.empty()).toBe(false);
  });
});
