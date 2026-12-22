import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { IncomeStatementPage } from './income-statement.page';
import { IncomeStatementReport } from '../../../../core/api/financial-reporting.service';
import { environment } from '../../../../../environments/environment';
import { of } from 'rxjs';
import { DimensionsService } from '../../../accounting/data/dimensions.service';

describe('IncomeStatementPage', () => {
  let fixture: ComponentFixture<IncomeStatementPage>;
  let component: IncomeStatementPage;
  let httpMock: HttpTestingController;

  const report: IncomeStatementReport = {
    period: { startDate: '2026-01-01', endDate: '2026-03-31' },
    ledger: { id: 'l1', name: 'Principal', currency: 'DOP' },
    revenue: {
      sections: [
        {
          category: 'OPERATING_REVENUE',
          accounts: [
            {
              accountId: 'a1',
              code: '4101',
              name: { es: 'Ventas', en: 'Sales' },
              type: 'REVENUE',
              category: 'OPERATING_REVENUE',
              amount: 400_000,
            },
          ],
          subtotal: 400_000,
        },
      ],
      total: 400_000,
    },
    costOfSales: { accounts: [], total: 100_000 },
    grossProfit: 300_000,
    operatingExpenses: { accounts: [], total: 120_000 },
    operatingIncome: 180_000,
    nonOperating: { income: { accounts: [], total: 0 }, expenses: { accounts: [], total: 0 }, total: 0 },
    incomeBeforeTax: 180_000,
    incomeTax: { accounts: [], total: 0 },
    netIncome: 180_000,
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [IncomeStatementPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        // The analytic filter is context, not the statement: no dimensions, no filter, no request.
        { provide: DimensionsService, useValue: { forTagging: () => of([]) } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(IncomeStatementPage);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  const flush = (body: IncomeStatementReport = report) => {
    const request = httpMock.expectOne(
      (c) => c.url === `${environment.apiUrl}/financial-reporting/income-statement`,
    );
    request.flush(body);
    fixture.detectChanges();
    return request;
  };

  it('asks for the period and prints the server’s figures', () => {
    fixture.detectChanges();
    const request = flush();

    expect(request.request.params.get('startDate')).toBe(component.startDate());
    expect(component.report()?.netIncome).toBe(180_000);
    expect(fixture.nativeElement.textContent).toContain('4101');
  });

  /**
   * After the operation: other income and other expenses under their own titles, the result before
   * tax and the tax. The page used to list both under one title with the expenses already negative.
   */
  it('shows what comes after the operation, each block in its own sense', () => {
    const line = (code: string, category: string, amount: number) => ({ accountId: code, code, name: { es: code }, type: 'EXPENSE', category, amount });
    fixture.detectChanges();
    flush({
      ...report,
      nonOperating: {
        income: { accounts: [line('4900', 'NON_OPERATING_REVENUE', 12_000)], total: 12_000 },
        expenses: { accounts: [line('5700', 'NON_OPERATING_EXPENSE', 7_000)], total: 7_000 },
        total: 5_000,
      },
      incomeBeforeTax: 185_000,
      incomeTax: { accounts: [line('5950', 'INCOME_TAX_EXPENSE', 49_950)], total: 49_950 },
      netIncome: 135_050,
    });

    const text: string = fixture.nativeElement.textContent;
    const order = [
      'reports.income_statement.operating_income',
      'accounting.categories.non_operating_revenue',
      '4900',
      'accounting.categories.non_operating_expense',
      '5700',
      'reports.income_statement.income_before_tax',
      '5950',
      'accounting.categories.income_tax_expense',
      'reports.income_statement.net_income',
    ].map((token) => text.indexOf(token));
    expect(order.every((position) => position >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text).not.toMatch(/[-−(]\s*7[.,]?000/);
  });

  it('leaves out the blocks that have no accounts, and the result before a tax there is not', () => {
    fixture.detectChanges();
    flush();
    const text: string = fixture.nativeElement.textContent;
    expect(text).not.toContain('accounting.categories.non_operating_revenue');
    expect(text).not.toContain('reports.income_statement.income_before_tax');
  });

  it('derives gross margin from the two figures the server sent', () => {
    fixture.detectChanges();
    flush();
    expect(component.grossMargin()).toBeCloseTo(0.75, 6);
  });

  it('reports no margin rather than 0% when there is no revenue', () => {
    fixture.detectChanges();
    flush({
      ...report,
      revenue: { sections: [], total: 0 },
      grossProfit: -100_000,
    });
    // A margin on nothing is absent, not zero — printing 0 % would read as break-even.
    expect(component.grossMargin()).toBeNull();
  });
});
