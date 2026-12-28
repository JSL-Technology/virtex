import { provideTestBranches } from '../../../core/tenancy/branches.service.testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute } from '@angular/router';
import { AgingPage } from './aging.page';
import type { AgingReport } from '@virtex/shared/types';
import { environment } from '../../../../environments/environment';
import { provideTranslateService } from '@ngx-translate/core';
import { TRANSLATE_STORE_PROVIDERS } from '../../../../testing/api-errors';

/**
 * Ageing existed on neither side of the product. One component serves both, so the assertion that
 * matters most is that the route's own data decides which endpoint it calls — getting that wrong
 * would show a treasurer the receivables when they asked what to pay.
 */
describe('AgingPage', () => {
  let fixture: ComponentFixture<AgingPage>;
  let httpMock: HttpTestingController;

  const report: AgingReport = {
    asOfDate: '2026-03-31',
    rows: [
      {
        partyId: 'p1',
        partyName: 'Suplidora del Caribe',
        current: 1_000,
        buckets: [
          { label: '1-30', from: 1, to: 30, amount: 500 },
          { label: '31-60', from: 31, to: 60, amount: 0 },
          { label: '61-90', from: 61, to: 90, amount: 0 },
          { label: '90+', from: 91, to: null, amount: 250 },
        ],
        total: 1_750,
        inFavour: 0,
      },
    ],
    totals: {
      current: 1_000,
      buckets: [
        { label: '1-30', from: 1, to: 30, amount: 500 },
        { label: '31-60', from: 31, to: 60, amount: 0 },
        { label: '61-90', from: 61, to: 90, amount: 0 },
        { label: '90+', from: 91, to: null, amount: 250 },
      ],
      total: 1_750,
      inFavour: 0,
    },
    currencyCode: 'DOP',
    controlAccountBalance: 1_750,
    controlAccountDifference: 0,
    coversWholeCompany: true,
    unconvertedDocuments: 0,
  };

  const build = async (side: 'payables' | 'receivables') => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [AgingPage],
      providers: [
        provideTranslateService(),
        ...TRANSLATE_STORE_PROVIDERS,
        provideTestBranches(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { data: { side } } } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AgingPage);
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  };

  it('asks accounts payable when the route says payables', async () => {
    await build('payables');
    const request = httpMock.expectOne(
      (candidate) => candidate.url === `${environment.apiUrl}/accounts-payable/aging`,
    );
    request.flush(report);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Suplidora del Caribe');
    httpMock.verify();
  });

  it('asks customer payments when the route says receivables', async () => {
    await build('receivables');
    const request = httpMock.expectOne(
      (candidate) => candidate.url === `${environment.apiUrl}/customer-payments/aging`,
    );
    request.flush(report);
    fixture.detectChanges();
    httpMock.verify();
  });

  it('never shows the debts of one branch under the name of another, nor when it could not ask', async () => {
    await build('receivables');
    const ask = () => httpMock.expectOne((candidate) => candidate.url === `${environment.apiUrl}/customer-payments/aging`);
    const company = ask();
    fixture.componentInstance.onBranchChange('b1');
    expect(company.cancelled).toBe(true);
    httpMock.expectOne((candidate) => candidate.params.get('branchId') === 'b1').flush(report);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Suplidora del Caribe');

    fixture.componentInstance.onBranchChange('b2');
    httpMock.expectOne((candidate) => candidate.params.get('branchId') === 'b2').flush(null, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Suplidora del Caribe');
    expect(fixture.nativeElement.querySelector('vx-error-state')).not.toBeNull();
    httpMock.verify();
  });

  it('places each bucket under its own column, whatever order they arrive in', async () => {
    await build('payables');
    const reversed: AgingReport = {
      ...report,
      rows: [{ ...report.rows[0], buckets: [...report.rows[0].buckets].reverse() }],
    };
    httpMock
      .expectOne((candidate) => candidate.url === `${environment.apiUrl}/accounts-payable/aging`)
      .flush(reversed);
    fixture.detectChanges();

    const cells = [...fixture.nativeElement.querySelectorAll('tbody td.numeric')].map(
      (cell: HTMLElement) => cell.textContent?.trim(),
    );
    // current, 1-30, 31-60, 61-90, 90+, total — matched by label, not by position.
    expect(cells[1]).toContain('500');
    expect(cells[4]).toContain('250');
    httpMock.verify();
  });

  it('states the tie-out to the control account and calls it reconciled when it agrees', async () => {
    await build('payables');
    httpMock
      .expectOne((candidate) => candidate.url === `${environment.apiUrl}/accounts-payable/aging`)
      .flush(report);
    fixture.detectChanges();

    const tieout = fixture.nativeElement.querySelector('.control-tieout');
    expect(tieout).toBeTruthy();
    expect(tieout.textContent).toContain('1,750');
    expect(tieout.classList).not.toContain('control-tieout--off');
    expect(fixture.componentInstance.tiesOut()).toBe(true);
    httpMock.verify();
  });

  it('says what is owed the other way, and only when something is', async () => {
    await build('receivables');
    const ask = () => httpMock.expectOne((candidate) => candidate.url === `${environment.apiUrl}/customer-payments/aging`);
    ask().flush(report);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('reports.aging.in_favour_of_customer');

    fixture.componentInstance.onDateChange('2026-04-30');
    ask().flush({
      ...report,
      rows: [{ ...report.rows[0], inFavour: 100 }],
      totals: { ...report.totals, inFavour: 100 },
      controlAccountBalance: 1_650,
    } satisfies AgingReport);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.control-tieout').textContent).toContain('reports.aging.in_favour_of_customer');
    expect(fixture.nativeElement.querySelector('tbody td:last-child').textContent).toContain('100');
    expect(fixture.componentInstance.tiesOut()).toBe(true);
    httpMock.verify();
  });

  it('flags a subledger that does not agree with its control account', async () => {
    await build('payables');
    httpMock
      .expectOne((candidate) => candidate.url === `${environment.apiUrl}/accounts-payable/aging`)
      .flush({
        ...report,
        controlAccountBalance: 1_500,
        controlAccountDifference: 250,
        unconvertedDocuments: 2,
      } satisfies AgingReport);
    fixture.detectChanges();

    const tieout = fixture.nativeElement.querySelector('.control-tieout');
    expect(tieout.classList).toContain('control-tieout--off');
    expect(fixture.componentInstance.tiesOut()).toBe(false);
    // The caveat about documents held at a stale rate only appears when there are any.
    expect(tieout.querySelector('.caveat')).toBeTruthy();
    httpMock.verify();
  });
});
