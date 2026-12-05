import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { FixedAssetEventPage } from './fixed-asset-event.page';
import { FixedAssetPage } from './fixed-asset.page';
import { FixedAsset, FixedAssetEvent, FixedAssetsService } from '../data/fixed-assets.service';
import { NotificationService } from '../../../core/services/notification';
import { DialogService } from '../../../core/services/dialog.service';
import { ChartOfAccountsApiService } from '../../../core/api/chart-of-accounts.service';
import { BranchesService } from '../../../core/tenancy/branches.service';
import { ActiveOrganizationService } from '../../../core/tenancy/active-organization.service';
import { AuthService } from '../../../core/services/auth';
import { authServiceMock } from '../../../../testing/service-mocks';

/**
 * What happens to an asset's value after it is registered, on screen (audit 2026-11-07, FINB-16):
 * the form says what each kind of event needs, asks the server what it will record before saving
 * it, and the asset's page shows its history and voids the latest event with its reason.
 */
describe('fixed-asset events', () => {
  const asset = (overrides: Partial<FixedAsset> = {}): FixedAsset => ({
    id: 'fa-1',
    number: 'AF-2026-000001',
    name: 'QA-Prensa',
    description: null,
    branchId: null,
    acquisitionDate: '2026-01-01',
    inServiceDate: '2026-01-01',
    cost: 24_000,
    quantity: 1,
    transactionCurrency: null,
    transactionAmount: null,
    transactionRate: null,
    residualValue: 0,
    usefulLifeMonths: 24,
    depreciationMethod: 'STRAIGHT_LINE',
    decliningAnnualRate: null,
    depreciationConvention: 'FULL_MONTH',
    categoryId: null,
    category: null,
    taxBook: null,
    capitalizationMethod: 'POSTED',
    capitalizationEntryId: 'je-acq',
    capitalizationOffsetAccountId: 'acc-bank',
    bookValue: 15_000,
    accumulatedDepreciation: 4_000,
    accumulatedImpairment: 5_000,
    revaluedOn: null,
    revaluationSurplus: 0,
    revaluationDeficit: 0,
    disposalSurplusTransfer: 0,
    impairmentAccountId: 'acc-impairment',
    openingAccumulatedDepreciation: 0,
    depreciatedThrough: '2026-04-30',
    status: 'IN_USE',
    assetAccountId: 'acc-equipment',
    accumulatedDepreciationAccountId: 'acc-accum',
    depreciationExpenseAccountId: null,
    vendorBillId: null,
    disposalDate: null,
    disposalProceeds: null,
    disposalReason: null,
    disposalJournalEntryId: null,
    createdAt: '2026-01-01T12:00:00.000Z',
    ...overrides,
  });
  const event = (overrides: Partial<FixedAssetEvent> = {}): FixedAssetEvent => ({
    id: 'ev-1',
    type: 'IMPAIRMENT',
    date: '2026-05-15',
    amount: 5_000,
    recoverableAmount: 15_000,
    lifeExtensionMonths: 0,
    taxBasisIncrease: 0,
    transactionCurrency: null,
    transactionAmount: null,
    transactionRate: null,
    accountId: 'acc-impairment',
    capitalizationMethod: null,
    vendorBillId: null,
    sourceEntryId: null,
    counterAccountId: 'acc-loss',
    journalEntryId: 'je-imp',
    journalEntryNumber: 'ACT-FIJOS-2026-000004',
    costBefore: 24_000,
    accumulatedBefore: 4_000,
    impairmentBefore: 0,
    residualBefore: 0,
    residualAfter: 0,
    lifeBefore: 24,
    lifeAfter: 24,
    carryingAfter: 15_000,
    fairValue: null,
    surplusAccountId: null,
    costChange: 0,
    accumulatedEliminated: 0,
    impairmentEliminated: 0,
    surplusBefore: 0,
    surplusChange: 0,
    deficitBefore: 0,
    resultChange: -5_000,
    valuer: null,
    valuerIndependent: null,
    fraction: null,
    quantityBefore: 1,
    quantityAfter: 1,
    proceeds: null,
    cashAccountId: null,
    depreciationCharged: 0,
    taxBasisRemoved: 0,
    taxAccumulatedRemoved: 0,
    fromBranchId: null,
    toBranchId: null,
    reason: 'QA caída del mercado',
    createdByUserId: 'u-1',
    createdAt: '2026-05-15T12:00:00.000Z',
    voidedAt: null,
    voidedByUserId: null,
    voidReason: null,
    voidJournalEntryId: null,
    voidJournalEntryNumber: null,
    voidable: true,
    ...overrides,
  });

  let api: Record<string, jest.Mock>;
  let notifications: Record<string, jest.Mock>;
  let dialog: Record<string, jest.Mock>;

  beforeEach(() => {
    api = {
      get: jest.fn().mockReturnValue(of(asset())),
      schedule: jest.fn().mockReturnValue(of({ posted: [], projected: [], taxBook: null })),
      events: jest.fn().mockReturnValue(of([event()])),
      previewEvent: jest.fn().mockReturnValue(
        of({ type: 'IMPAIRMENT', date: '2026-05-15', carryingBefore: 20_000, amount: 5_000, carryingAfter: 15_000, costAfter: 24_000, lifeAfter: 24, residualAfter: 0, impairmentAfter: 5_000, carryingWithoutImpairment: null, reversalCap: null }),
      ),
      recordEvent: jest.fn().mockReturnValue(of(event())),
      voidEvent: jest.fn().mockReturnValue(of(event({ voidedAt: '2026-05-20T12:00:00.000Z', voidable: false }))),
      capitalizationSources: jest.fn().mockReturnValue(of({ rows: [], page: 1, pageSize: 50, total: 0, hasMore: false })),
    };
    notifications = { httpErrorMessage: jest.fn().mockReturnValue('el servidor dijo que no'), showHttpError: jest.fn(), showSuccess: jest.fn(), showError: jest.fn() };
    dialog = { confirm: jest.fn().mockResolvedValue(true), prompt: jest.fn().mockResolvedValue('QA medición repetida') };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: FixedAssetsService, useValue: api },
        { provide: NotificationService, useValue: notifications },
        { provide: DialogService, useValue: dialog },
        { provide: ChartOfAccountsApiService, useValue: { searchAccounts: () => of([]), getAccountById: (id: string) => of({ id, code: '1', name: 'x' }) } },
        { provide: BranchesService, useValue: { hasBranches: () => false, branches: () => [], mine: () => ({ branches: [], defaultBranchId: null }), ensureMine: () => Promise.resolve(), load: jest.fn() } },
        { provide: ActiveOrganizationService, useValue: { urlFor: (path: string) => path } },
        { provide: AuthService, useValue: authServiceMock({ permissions: ['fixed_assets:manage', 'fixed_assets:view'] }) },
      ],
    });
    TestBed.overrideComponent(FixedAssetEventPage, { set: { template: '' } });
    TestBed.overrideComponent(FixedAssetPage, { set: { template: '' } });
  });

  const formFor = (type?: string) => {
    const fixture = TestBed.createComponent(FixedAssetEventPage);
    fixture.componentRef.setInput('id', 'fa-1');
    if (type) fixture.componentRef.setInput('type', type);
    fixture.componentInstance.ngOnInit();
    return fixture.componentInstance;
  };

  it('opens on the kind of event asked for — an addition unless it names another', () => {
    expect(formFor().eventType()).toBe('ADDITION');
    expect(formFor('IMPAIRMENT').eventType()).toBe('IMPAIRMENT');
    expect(formFor('IMPAIRMENT_REVERSAL').titleKey()).toBe('fixed_assets.events.title.impairment_reversal');
    expect(formFor('SOMETHING').eventType()).toBe('ADDITION');
  });

  it('says what an addition needs, and sends its source without a date of its own', () => {
    const page = formFor('ADDITION');
    page.form.patchValue({ date: '2026-07-10', reason: '' });
    expect(page.inputOf()).toEqual({ problem: 'fixed_assets.event_reason_required' });
    page.form.patchValue({ reason: ' QA motor nuevo ', amount: 0 });
    expect(page.inputOf()).toEqual({ problem: 'fixed_assets.addition_amount_required' });
    page.form.patchValue({ amount: 3_000 });
    expect(page.inputOf()).toEqual({ problem: 'fixed_assets.capitalization_offset_required' });
    page.form.controls.capitalization.patchValue({ mode: 'POSTED', offsetAccountId: 'acc-bank', date: '2026-07-31' });
    page.form.patchValue({ lifeExtensionMonths: 6 });
    // No tax book: nothing said about one.
    expect(page.inputOf()).toEqual({
      input: { type: 'ADDITION', date: '2026-07-10', reason: 'QA motor nuevo', amount: 3_000, lifeExtensionMonths: 6, capitalization: { method: 'POSTED', offsetAccountId: 'acc-bank' } },
    });
  });

  it('an addition bought in another currency sends what it cost in it, and the rate only when said', () => {
    const page = formFor('ADDITION');
    page.form.patchValue({ date: '2026-07-10', reason: 'QA memoria', boughtInForeign: true });
    expect(page.inputOf()).toEqual({ problem: 'fixed_assets.transaction_currency_required' });
    page.form.patchValue({ transactionCurrency: 'qqd' });
    expect(page.inputOf()).toEqual({ problem: 'fixed_assets.transaction_amount_required', params: { currency: 'QQD' } });
    page.form.patchValue({ transactionAmount: 200 });
    page.form.controls.capitalization.patchValue({ mode: 'POSTED', offsetAccountId: 'acc-bank', date: '2026-07-31' });
    expect(page.inputOf()).toEqual({
      input: {
        type: 'ADDITION',
        date: '2026-07-10',
        reason: 'QA memoria',
        transactionCurrency: 'QQD',
        transactionAmount: 200,
        lifeExtensionMonths: 0,
        capitalization: { method: 'POSTED', offsetAccountId: 'acc-bank' },
      },
    });
    page.form.patchValue({ transactionRate: 61 });
    expect(page.inputOf()).toEqual({ input: expect.objectContaining({ transactionRate: 61 }) });
    // What it adds in the books' currency is the server's to work out: no amount is sent.
    expect('amount' in (page.inputOf() as { input: object }).input).toBe(false);
  });

  it('asks whether an addition goes into the tax basis only of an asset that keeps an open tax book', () => {
    api['get'].mockReturnValue(
      of(asset({ taxBook: { id: 'tb-1', taxCategoryCode: 'DO-2', method: 'DECLINING_BALANCE', annualRate: 0.25, convention: 'FULL_MONTH', cost: 24_000, openingAccumulated: 0, openingThrough: null, accumulatedDepreciation: 0, taxValue: 24_000, depreciatedThrough: null, closedOn: null, chargedMonths: 0 } })),
    );
    const page = formFor('ADDITION');
    page.form.patchValue({ date: '2026-07-10', reason: 'QA', amount: 1_000, addToTaxBasis: false });
    page.form.controls.capitalization.patchValue({ mode: 'SOURCE', source: 'JOURNAL_ENTRY|je-9|acc-equipment' });
    expect(page.inputOf()).toEqual({
      input: expect.objectContaining({ addToTaxBasis: false, capitalization: { method: 'JOURNAL_ENTRY', journalEntryId: 'je-9' } }),
    });
  });

  it('says what an impairment needs, and sends a revised residual only when stated', () => {
    const page = formFor('IMPAIRMENT');
    page.form.patchValue({ date: '2026-05-15', reason: 'QA caída del mercado' });
    expect(page.inputOf()).toEqual({ problem: 'fixed_assets.recoverable_amount_required' });
    page.form.patchValue({ recoverableAmount: 15_000 });
    expect(page.inputOf()).toEqual({ problem: 'fixed_assets.impairment_loss_account_required' });
    page.form.patchValue({ counterAccountId: 'acc-loss' });
    expect(page.inputOf()).toEqual({ input: { type: 'IMPAIRMENT', date: '2026-05-15', reason: 'QA caída del mercado', recoverableAmount: 15_000, counterAccountId: 'acc-loss' } });
    page.form.patchValue({ residualValue: 500 });
    expect(page.inputOf()).toEqual({ input: expect.objectContaining({ residualValue: 500 }) });
    // A reversal asks for the income account instead.
    const reversal = formFor('IMPAIRMENT_REVERSAL');
    reversal.form.patchValue({ date: '2026-09-10', reason: 'QA', recoverableAmount: 20_000 });
    expect(reversal.inputOf()).toEqual({ problem: 'fixed_assets.reversal_income_account_required' });
  });

  it('asks the server what it will record, shows the refusal when it refuses, and records it', () => {
    const page = formFor('IMPAIRMENT');
    page.form.patchValue({ date: '2026-05-15', reason: 'QA', recoverableAmount: 15_000, counterAccountId: 'acc-loss' });
    page.preview();
    expect(api['previewEvent']).toHaveBeenCalledWith('fa-1', expect.objectContaining({ type: 'IMPAIRMENT', recoverableAmount: 15_000 }));
    expect(page.assessment()).toMatchObject({ carryingBefore: 20_000, amount: 5_000, carryingAfter: 15_000 });

    api['previewEvent'].mockReturnValueOnce(throwError(() => new Error('409')));
    page.preview();
    expect(page.assessment()).toBeNull();
    expect(page.problems()).toEqual([{ message: 'el servidor dijo que no' }]);

    page.save();
    expect(api['recordEvent']).toHaveBeenCalledWith('fa-1', expect.objectContaining({ type: 'IMPAIRMENT' }));
    expect(notifications['showSuccess']).toHaveBeenCalledWith('fixed_assets.events.saved', { number: 'AF-2026-000001' });
  });

  it('shows the asset net of its impairment, its history, and voids the latest event with the reason given', async () => {
    const fixture = TestBed.createComponent(FixedAssetPage);
    fixture.componentRef.setInput('id', 'fa-1');
    const page = fixture.componentInstance;
    page.ngOnInit();
    expect(api['events']).toHaveBeenCalledWith('fa-1');
    expect(page.events()).toHaveLength(1);
    expect(page.impaired()).toBe(true);
    // 24 000 − 4 000 − 5 000.
    expect(page.carrying()).toBe(15_000);

    await page.voidEvent(page.events()[0]);
    expect(dialog['prompt']).toHaveBeenCalledWith(expect.objectContaining({ title: 'fixed_assets.events.void_title', placeholder: 'fixed_assets.events.void_reason' }));
    expect(api['voidEvent']).toHaveBeenCalledWith('fa-1', 'ev-1', 'QA medición repetida');
    expect(notifications['showSuccess']).toHaveBeenCalledWith('fixed_assets.events.voided_ok', { number: 'AF-2026-000001' });

    // Cancelled, nothing is voided.
    dialog['prompt'].mockResolvedValueOnce(null);
    api['voidEvent'].mockClear();
    await page.voidEvent(page.events()[0]);
    expect(api['voidEvent']).not.toHaveBeenCalled();
  });
});
