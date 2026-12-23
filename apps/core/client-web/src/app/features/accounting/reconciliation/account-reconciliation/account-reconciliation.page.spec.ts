import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AccountReconciliationPage } from './account-reconciliation.page';
import { BankAccount } from '../../../../core/api/treasury.service';
import {
  BankStatement,
  ReconciliationSummary,
  TransactionSuggestion,
} from '../../data/reconciliation.service';
import { AuthService } from '../../../../core/services/auth';
import { DialogService } from '../../../../core/services/dialog.service';
import { NotificationAction, NotificationService } from '../../../../core/services/notification';
import { authServiceMock } from '../../../../../testing/service-mocks';
import { environment } from '../../../../../environments/environment';
import { TRANSLATE_STORE_PROVIDERS, apiErrorBody, useCatalogue } from '../../../../../testing/api-errors';
import { answered, answering } from '../../../../../testing/consequences';

/**
 * The page it replaces rendered an empty table from a signal nothing ever wrote to, for every
 * tenant, always. What matters now is that the proof reaches the screen — a reader who is not
 * shown the difference cannot tell a reconciled account from an unreconciled one — and that the
 * button which closes a statement is only offered when the server would accept it.
 */
describe('AccountReconciliationPage', () => {
  let fixture: ComponentFixture<AccountReconciliationPage>;
  let component: AccountReconciliationPage;
  let httpMock: HttpTestingController;
  const dialog = answering();

  const API = environment.apiUrl;

  const bankAccount: BankAccount = {
    id: 'b1',
    name: 'Popular corriente',
    bankId: null,
    bankName: 'Banco Popular',
    accountNumber: '7901234567',
    iban: null,
    swiftBic: null,
    accountType: 'CHECKING',
    currencyCode: 'DOP',
    glAccountId: 'gl1',
    openingBalance: 0,
    openingDate: null,
    isActive: true,
    notes: null,
  };

  const statement: BankStatement = {
    id: 's1',
    bankAccountId: 'b1',
    fileName: 'marzo.csv',
    startDate: '2026-03-01',
    endDate: '2026-03-31',
    startingBalance: 0,
    endingBalance: 10_000,
    status: 'IMPORTED',
    importError: null,
    reconciledAt: null,
    transactions: [
      {
        id: 't1',
        date: '2026-03-05',
        description: 'Deposito cliente Perez',
        reference: null,
        debit: 10_000,
        credit: 0,
        status: 'UNMATCHED',
        matchId: null,
        exclusionReason: null,
        sourceRow: 2,
      },
    ],
  };

  const balanced: ReconciliationSummary = {
    statementId: 's1',
    bankAccountId: 'b1',
    startDate: '2026-03-01',
    endDate: '2026-03-31',
    status: 'IMPORTED',
    statementEndingBalance: 10_000,
    bookBalance: 10_000,
    outstandingLedgerAmount: 0,
    outstandingLedgerCount: 0,
    unrecordedStatementAmount: 0,
    unrecordedStatementCount: 0,
    adjustedBankBalance: 10_000,
    adjustedBookBalance: 10_000,
    difference: 0,
    isReconciled: true,
    statementIsInternallyConsistent: true,
    statementInternalDifference: 0,
  };

  const suggestion: TransactionSuggestion = {
    bankTransactionId: 't1',
    date: '2026-03-05',
    description: 'Deposito cliente Perez',
    amount: 10_000,
    candidates: [
      {
        journalEntryLineId: 'l1',
        journalEntryId: 'e1',
        entryNumber: 'BANCOS-2026-000001',
        date: '2026-03-05',
        description: 'Cobro cliente',
        amount: 10_000,
        score: 100,
        reasons: ['amount', 'same_day'],
      },
    ],
    candidateGroups: [],
    suggestedRuleId: null,
    confidence: 'safe',
  };

  /** Two lines of the same amount the score cannot separate. */
  const ambiguous: TransactionSuggestion = {
    ...suggestion,
    confidence: 'review',
    candidates: [
      { ...suggestion.candidates[0], journalEntryLineId: 'l1', score: 90, reasons: ['amount', 'same_day'] },
      { ...suggestion.candidates[0], journalEntryLineId: 'l2', score: 90, reasons: ['amount', 'same_day'] },
    ],
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AccountReconciliationPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ...TRANSLATE_STORE_PROVIDERS,
        { provide: AuthService, useValue: authServiceMock({ user: { id: 'u1' }, permissions: ['*'] }) },
        { provide: DialogService, useValue: dialog },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AccountReconciliationPage);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
  });

  /** Bank accounts, then the statement list, then the three the workbench loads for a statement. */
  const accountSettings = {
    bankAccountId: 'b1', autoConfirm: false, configuredMinScore: 95, minScore: 96, precision: 0.98, samples: 50,
    paused: false, pausedAt: null, pausedReason: null, inherits: { autoConfirm: true, minScore: true },
  };

  const openStatement = (summary: ReconciliationSummary = balanced, suggestions = [suggestion], categories: unknown[] = []) => {
    httpMock.expectOne((c) => c.url === `${API}/reconciliation/settings`).flush({ autoConfirm: false, minScore: 95 });
    httpMock.expectOne((c) => c.url === `${API}/treasury/bank-accounts`).flush([bankAccount]);
    httpMock.expectOne((c) => c.url === `${API}/reconciliation/bank-accounts/b1/settings`).flush(accountSettings);
    httpMock.expectOne((c) => c.url === `${API}/reconciliation/statements`).flush([statement]);
    httpMock.expectOne((c) => c.url === `${API}/reconciliation/statements/s1`).flush(statement);
    httpMock.expectOne((c) => c.url === `${API}/reconciliation/statements/s1/categories`).flush(categories);
    httpMock
      .expectOne((c) => c.url === `${API}/reconciliation/statements/s1/summary`)
      .flush(summary);
    httpMock
      .expectOne((c) => c.url === `${API}/reconciliation/statements/s1/suggestions`)
      .flush(suggestions);
    fixture.detectChanges();
  };

  /** What the workbench reloads after any change. */
  const reload = () => {
    httpMock.expectOne((c) => c.url === `${API}/reconciliation/statements/s1`).flush(statement);
    httpMock.expectOne((c) => c.url === `${API}/reconciliation/statements/s1/summary`).flush(balanced);
    httpMock.expectOne((c) => c.url === `${API}/reconciliation/statements/s1/categories`).flush([]);
    httpMock.expectOne((c) => c.url === `${API}/reconciliation/statements/s1/suggestions`).flush([]);
  };

  /** Matching teaches the account: its settings are read again too. */
  const learned = () => httpMock.expectOne((c) => c.url === `${API}/reconciliation/bank-accounts/b1/settings`).flush(accountSettings);

  it('opens the tenant’s first statement and shows the proof', () => {
    fixture.detectChanges();
    openStatement();

    expect(component.summary()?.difference).toBe(0);
    const text = fixture.nativeElement.textContent as string;
    expect(fixture.nativeElement.querySelector('.proof')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.proof__difference--ok')).toBeTruthy();
    expect(text).toContain('Deposito cliente Perez');
    httpMock.verify();
  });

  it('offers to close only when the server would accept it', () => {
    fixture.detectChanges();
    // Balanced, but a movement is still unmatched: the server refuses, so the page does not offer.
    openStatement({ ...balanced, unrecordedStatementCount: 1, unrecordedStatementAmount: 10_000 });

    expect(component.canClose()).toBe(false);
    httpMock.verify();
  });

  it('will not confirm a match whose two sides disagree', () => {
    fixture.detectChanges();
    openStatement();

    component.openTransaction('t1');
    expect(component.canConfirm(suggestion)).toBe(false);

    component.toggleLine('l1');
    expect(component.selectedTotal(suggestion)).toBe(10_000);
    expect(component.canConfirm(suggestion)).toBe(true);
    httpMock.verify();
  });

  it("surfaces the server's reason when an operation is refused", () => {
    useCatalogue({ 'reconciliation.match_sides_do_not_agree': 'La conciliación no balancea.' });
    fixture.detectChanges();
    openStatement();

    component.openTransaction('t1');
    component.toggleLine('l1');
    component.confirmMatch(suggestion);

    httpMock
      .expectOne((c) => c.url === `${API}/reconciliation/matches`)
      .flush(apiErrorBody(400, 'reconciliation.match_sides_do_not_agree'), { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();

    // The refusal IS the information — swallowing it into a generic failure hides why.
    expect(component.errorMessage()).toBe('La conciliación no balancea.');
    httpMock.verify();
  });

  it('confirms every safe suggestion at once, says how many, and takes back exactly those', async () => {
    fixture.detectChanges();
    openStatement();

    const said = jest.spyOn(TestBed.inject(NotificationService), 'showSuccess');
    expect(component.safeCount()).toBe(1);
    const button = [...fixture.nativeElement.querySelectorAll('button')].find((b: HTMLButtonElement) =>
      b.textContent?.includes('accounting.reconciliation.apply_safe'),
    ) as HTMLButtonElement;
    button.click();

    httpMock.expectOne((c) => c.url === `${API}/reconciliation/statements/s1/apply-safe` && c.method === 'POST').flush({ applied: 1, matchIds: ['m1'] });
    await answered();
    learned();
    reload();

    // The notice carries the way back, and it names what this press did — not every automatic match.
    const [key, params, action] = said.mock.lastCall as [string, unknown, NotificationAction];
    expect([key, params]).toEqual(['consequences.match_safe_suggestions.done', { count: 1 }]);
    action.handler?.();
    const undo = httpMock.expectOne((c) => c.url === `${API}/reconciliation/statements/s1/unmatch` && c.method === 'POST');
    expect(undo.request.body).toEqual({ matchIds: ['m1'] });
    undo.flush({ undone: 1 });
    await answered();
    learned();
    reload();
    httpMock.verify();
  });

  it('shows why each candidate scored what it did', () => {
    fixture.detectChanges();
    openStatement();
    component.openTransaction('t1');
    fixture.detectChanges();

    const chips = [...fixture.nativeElement.querySelectorAll('.reason-chip')].map((chip: HTMLElement) => chip.textContent?.trim());
    expect(chips).toEqual(['accounting.reconciliation.match_reason.amount', 'accounting.reconciliation.match_reason.same_day']);
    httpMock.verify();
  });

  it('asks the assistant only between candidates the score cannot separate, and ticks its choice', () => {
    fixture.detectChanges();
    openStatement(balanced, [ambiguous]);

    expect(component.canAskAssistant(suggestion)).toBe(false);
    expect(component.canAskAssistant(ambiguous)).toBe(true);

    component.openTransaction('t1');
    component.askAssistant(ambiguous);
    httpMock
      .expectOne((c) => c.url === `${API}/reconciliation/statements/s1/transactions/t1/resolve`)
      .flush({ chosenId: 'l2', reason: 'La referencia 4471 aparece en el asiento.' });

    // Ticked, not matched: the person still confirms.
    expect(component.isLineSelected('l2')).toBe(true);
    expect(component.isLineSelected('l1')).toBe(false);
    expect(component.resolutions().get('t1')?.reason).toContain('4471');
    httpMock.expectNone((c) => c.url === `${API}/reconciliation/matches`);
    httpMock.verify();
  });

  it('turns automatic confirmation on for the company', () => {
    fixture.detectChanges();
    openStatement();

    component.toggleAutoConfirm(true);
    const request = httpMock.expectOne((c) => c.url === `${API}/reconciliation/settings` && c.method === 'PATCH');
    expect(request.request.body).toEqual({ autoConfirm: true });
    request.flush({ autoConfirm: true, minScore: 95 });

    expect(component.settings()?.autoConfirm).toBe(true);
    httpMock.verify();
  });

  it('shows the account\'s calibrated threshold, and books a suggested category with one click', () => {
    fixture.detectChanges();
    openStatement(balanced, [], [
      { bankTransactionId: 't1', accountId: 'a-fees', accountCode: '5210', accountName: { es: 'Comisiones bancarias' }, probability: 0.92, support: 7, evidence: ['comision'] },
    ]);
    const text: string = fixture.nativeElement.textContent;
    expect(text).toContain('accounting.reconciliation.calibration');
    expect(fixture.nativeElement.querySelector('.category-hint')).toBeTruthy();

    component.applyCategory(component.categories().get('t1')!);
    const request = httpMock.expectOne((c) => c.url === `${API}/reconciliation/statements/s1/transactions/t1/categorize` && c.method === 'POST');
    expect(request.request.body).toEqual({ accountId: 'a-fees' });
    request.flush({ matchId: 'm1' });
    reload();
    httpMock.verify();
  });

  it('undoes what was matched without a person, once asked, and resumes a paused account', async () => {
    fixture.detectChanges();
    openStatement();
    await component.undoAutomatic();
    expect(dialog.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'consequences.undo_automatic_matches.title' }));
    httpMock.expectOne((c) => c.url === `${API}/reconciliation/statements/s1/undo-automatic` && c.method === 'POST').flush({ undone: 3 });
    httpMock.expectOne((c) => c.url === `${API}/reconciliation/bank-accounts/b1/settings`).flush({ ...accountSettings, paused: true });
    reload();
    expect(component.lastUndone()).toBe(3);
    expect(component.accountSettings()?.paused).toBe(true);

    component.resumeAccount();
    const resume = httpMock.expectOne((c) => c.url === `${API}/reconciliation/bank-accounts/b1/settings` && c.method === 'PATCH');
    expect(resume.request.body).toEqual({ resume: true });
    resume.flush(accountSettings);
    expect(component.accountSettings()?.paused).toBe(false);
    httpMock.verify();
  });
});
