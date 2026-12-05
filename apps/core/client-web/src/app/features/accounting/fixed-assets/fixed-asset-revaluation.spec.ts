import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { firstValueFrom, of } from 'rxjs';
import { FixedAssetEventPage } from './fixed-asset-event.page';
import { FixedAssetPage } from './fixed-asset.page';
import { FixedAssetClassRevaluationPage } from './fixed-asset-class-revaluation.page';
import { FixedAssetCategoryFormPage } from './fixed-asset-category-form.page';
import { DepreciationRunDetailPage } from './depreciation-run-detail.page';
import { ClassMember, FixedAsset, FixedAssetCategory, FixedAssetEventAssessment, FixedAssetsService } from '../data/fixed-assets.service';
import { revaluationSurplusAccounts } from '../../../core/services/account-selection';
import { Account } from '../../../core/models/account.model';
import { NotificationService } from '../../../core/services/notification';
import { DialogService } from '../../../core/services/dialog.service';
import { ChartOfAccountsApiService } from '../../../core/api/chart-of-accounts.service';
import { BranchesService } from '../../../core/tenancy/branches.service';
import { ActiveOrganizationService } from '../../../core/tenancy/active-organization.service';
import { AuthService } from '../../../core/services/auth';
import { authServiceMock } from '../../../../testing/service-mocks';

/**
 * The revaluation model on screen (IAS 16.31-42; audit 2026-11-07, FINB-16): a class carried at fair
 * value with an equity account for its surplus; a revaluation asked for what it needs, the result's
 * account only when the server says the result takes a part; an impaired revalued asset whose
 * surplus may take it all; the whole class revalued at once, the gain and the loss to their own
 * accounts; the asset's surplus on its page; the surplus each month realized.
 */
describe('fixed-asset revaluation', () => {
  const building = (overrides: Partial<FixedAsset> = {}): FixedAsset => ({
    id: 'fa-1',
    number: 'AF-2026-000010',
    name: 'QA-Edificio',
    description: null,
    branchId: null,
    acquisitionDate: '2025-01-01',
    inServiceDate: '2025-01-01',
    cost: 120_000,
    quantity: 1,
    transactionCurrency: null,
    transactionAmount: null,
    transactionRate: null,
    residualValue: 0,
    usefulLifeMonths: 120,
    depreciationMethod: 'STRAIGHT_LINE',
    decliningAnnualRate: null,
    depreciationConvention: 'FULL_MONTH',
    categoryId: 'cat-edif',
    category: { id: 'cat-edif', code: 'EDIF', name: 'Edificios', nameTranslations: {}, measurementModel: 'REVALUATION', surplusTransfer: 'ON_USE' },
    taxBook: null,
    capitalizationMethod: 'POSTED',
    capitalizationEntryId: 'je-1',
    capitalizationOffsetAccountId: 'acc-bank',
    bookValue: 108_000,
    accumulatedDepreciation: 12_000,
    accumulatedImpairment: 0,
    revaluedOn: null,
    revaluationSurplus: 0,
    revaluationDeficit: 0,
    disposalSurplusTransfer: 0,
    openingAccumulatedDepreciation: 0,
    depreciatedThrough: '2025-12-31',
    status: 'IN_USE',
    assetAccountId: 'acc-building',
    accumulatedDepreciationAccountId: 'acc-accum',
    impairmentAccountId: 'acc-impairment',
    depreciationExpenseAccountId: null,
    vendorBillId: null,
    disposalDate: null,
    disposalProceeds: null,
    disposalReason: null,
    disposalJournalEntryId: null,
    createdAt: '2025-01-01T12:00:00.000Z',
    ...overrides,
  });
  const assessment = (overrides: Partial<FixedAssetEventAssessment> = {}): FixedAssetEventAssessment => ({
    type: 'REVALUATION',
    date: '2026-01-15',
    carryingBefore: 108_000,
    amount: 27_000,
    carryingAfter: 135_000,
    costAfter: 135_000,
    accumulatedAfter: 0,
    lifeAfter: 120,
    residualAfter: 0,
    impairmentAfter: 0,
    carryingWithoutImpairment: null,
    reversalCap: null,
    fairValue: 135_000,
    costChange: 15_000,
    accumulatedEliminated: 12_000,
    impairmentEliminated: 0,
    monthsElapsed: 12,
    surplusBefore: 0,
    surplusChange: 27_000,
    surplusAfter: 27_000,
    reversibleInResult: 0,
    resultChange: 0,
    deficitAfter: 0,
    resultAccountRequired: false,
    measurementModel: 'REVALUATION',
    revalued: false,
    fraction: null,
    quantityAfter: 1,
    proceeds: null,
    depreciationCharged: 0,
    partCarrying: null,
    fromBranchId: null,
    toBranchId: null,
    transactionCurrency: null,
    transactionAmount: null,
    transactionRate: null,
    ...overrides,
  });
  const category = (overrides: Partial<FixedAssetCategory> = {}): FixedAssetCategory => ({
    id: 'cat-edif',
    code: 'EDIF',
    name: 'Edificios',
    nameTranslations: {},
    description: null,
    usefulLifeMonths: 120,
    depreciationMethod: 'STRAIGHT_LINE',
    decliningAnnualRate: null,
    depreciationConvention: 'FULL_MONTH',
    residualRate: 0,
    assetAccountId: 'acc-building',
    accumulatedDepreciationAccountId: 'acc-accum',
    depreciationExpenseAccountId: null,
    gainOnDisposalAccountId: null,
    lossOnDisposalAccountId: null,
    impairmentAccountId: 'acc-impairment',
    measurementModel: 'REVALUATION',
    revaluationSurplusAccountId: 'acc-surplus',
    surplusTransfer: 'ON_USE',
    taxCategoryCode: null,
    taxMethod: null,
    taxAnnualRate: null,
    isActive: true,
    ...overrides,
  });
  const member = (id: string, carrying: number): ClassMember => ({
    id,
    number: `AF-${id}`,
    name: `QA-${id}`,
    cost: carrying,
    accumulatedDepreciation: 0,
    accumulatedImpairment: 0,
    carrying,
    residualValue: 0,
    usefulLifeMonths: 24,
    revaluedOn: null,
    revaluationSurplus: 0,
  });

  const accounts: Account[] = [
    { id: 'acc-surplus', code: '3301', name: 'Superávit', type: 'EQUITY', category: 'OWNERS_EQUITY', nature: 'CREDIT', isPostable: true, isActive: true } as Account,
    { id: 'acc-retained', code: '3401', name: 'Ganancias acumuladas', type: 'EQUITY', category: 'RETAINED_EARNINGS', nature: 'CREDIT', isPostable: true, isActive: true } as Account,
    { id: 'acc-opening', code: '3901', name: 'Apertura', type: 'EQUITY', category: 'OWNERS_EQUITY', nature: 'CREDIT', isPostable: true, isActive: true, systemRole: 'OPENING_BALANCE_EQUITY' } as Account,
    { id: 'acc-gain', code: '4903', name: 'Reversión', type: 'REVENUE', category: 'NON_OPERATING_REVENUE', nature: 'CREDIT', isPostable: true, isActive: true } as Account,
    { id: 'acc-loss', code: '5903', name: 'Pérdida', type: 'EXPENSE', category: 'NON_OPERATING_EXPENSE', nature: 'DEBIT', isPostable: true, isActive: true } as Account,
  ];

  let api: Record<string, jest.Mock>;
  let notifications: Record<string, jest.Mock>;

  beforeEach(() => {
    api = {
      get: jest.fn().mockReturnValue(of(building())),
      schedule: jest.fn().mockReturnValue(of({ posted: [], projected: [], taxBook: null })),
      events: jest.fn().mockReturnValue(of([])),
      previewEvent: jest.fn().mockReturnValue(of(assessment())),
      recordEvent: jest.fn().mockReturnValue(of({ id: 'ev-1' })),
      getCategory: jest.fn().mockReturnValue(of(category())),
      createCategory: jest.fn().mockReturnValue(of(category())),
      updateCategory: jest.fn().mockReturnValue(of(category())),
      taxCategories: jest.fn().mockReturnValue(of(null)),
      classMembers: jest.fn().mockReturnValue(of([member('n', 15_000), member('s', 27_000)])),
      previewClassRevaluation: jest.fn(),
      revalueClass: jest.fn().mockReturnValue(of([{ id: 'ev-n' }, { id: 'ev-s' }])),
      getRun: jest.fn(),
    };
    notifications = { httpErrorMessage: jest.fn().mockReturnValue('el servidor dijo que no'), showHttpError: jest.fn(), showSuccess: jest.fn(), showError: jest.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: FixedAssetsService, useValue: api },
        { provide: NotificationService, useValue: notifications },
        { provide: DialogService, useValue: { confirm: jest.fn().mockResolvedValue(true), prompt: jest.fn() } },
        { provide: ChartOfAccountsApiService, useValue: { searchAccounts: () => of(accounts), getAccountById: (id: string) => of({ id, code: '1', name: 'x' }) } },
        { provide: BranchesService, useValue: { hasBranches: () => false, branches: () => [], mine: () => ({ branches: [], defaultBranchId: null }), ensureMine: () => Promise.resolve(), load: jest.fn() } },
        { provide: ActiveOrganizationService, useValue: { urlFor: (path: string) => path } },
        { provide: AuthService, useValue: authServiceMock({ permissions: ['fixed_assets:manage', 'fixed_assets:view'] }) },
      ],
    });
    for (const page of [FixedAssetEventPage, FixedAssetPage, FixedAssetClassRevaluationPage, FixedAssetCategoryFormPage, DepreciationRunDetailPage]) {
      TestBed.overrideComponent(page, { set: { template: '' } });
    }
  });

  const eventForm = (type: string) => {
    const fixture = TestBed.createComponent(FixedAssetEventPage);
    fixture.componentRef.setInput('id', 'fa-1');
    fixture.componentRef.setInput('type', type);
    fixture.componentInstance.ngOnInit();
    return fixture.componentInstance;
  };
  const searchOf = async (page: FixedAssetEventPage) =>
    (await firstValueFrom((page as unknown as { searchCounterAccounts: (q: string, l: number) => ReturnType<ChartOfAccountsApiService['searchAccounts']> }).searchCounterAccounts('', 20))).map((account) => account.id);

  it('offers the surplus only an equity account no process owns, and not retained earnings', () => {
    expect(revaluationSurplusAccounts(accounts).map((account) => account.id)).toEqual(['acc-surplus']);
  });

  it('a class at fair value needs its surplus account; a class at cost sends none', () => {
    const fixture = TestBed.createComponent(FixedAssetCategoryFormPage);
    const page = fixture.componentInstance;
    page.ngOnInit();
    page.form.patchValue({ code: 'EDIF', name: 'Edificios', measurementModel: 'REVALUATION', surplusTransfer: 'ON_USE' });
    expect(page.revaluation()).toBe(true);
    page.save();
    expect(api['createCategory']).not.toHaveBeenCalled();
    expect(page.problems()).toContainEqual({ message: 'fixed_assets.revaluation_surplus_account_required' });

    page.form.patchValue({ revaluationSurplusAccountId: 'acc-surplus', impairmentAccountId: 'acc-impairment' });
    page.save();
    expect(api['createCategory']).toHaveBeenCalledWith(
      expect.objectContaining({ measurementModel: 'REVALUATION', revaluationSurplusAccountId: 'acc-surplus', surplusTransfer: 'ON_USE', impairmentAccountId: 'acc-impairment' }),
    );

    // Back to cost: the surplus account is not sent along.
    api['createCategory'].mockClear();
    page.form.patchValue({ measurementModel: 'COST' });
    page.save();
    expect(api['createCategory']).toHaveBeenCalledWith(expect.objectContaining({ measurementModel: 'COST', revaluationSurplusAccountId: null }));
  });

  it('loads a category with its model, surplus account and transfer policy', () => {
    const fixture = TestBed.createComponent(FixedAssetCategoryFormPage);
    fixture.componentRef.setInput('id', 'cat-edif');
    const page = fixture.componentInstance;
    page.ngOnInit();
    expect(page.form.getRawValue()).toMatchObject({ measurementModel: 'REVALUATION', revaluationSurplusAccountId: 'acc-surplus', surplusTransfer: 'ON_USE', impairmentAccountId: 'acc-impairment' });
    expect(page.revaluation()).toBe(true);
  });

  it('a revaluation asks for its fair value, sends what is revised with it, and the valuer', () => {
    const page = eventForm('REVALUATION');
    expect(page.eventType()).toBe('REVALUATION');
    expect(page.titleKey()).toBe('fixed_assets.events.title.revaluation');
    page.form.patchValue({ date: '2026-01-15', reason: 'QA tasación' });
    expect(page.inputOf()).toEqual({ problem: 'fixed_assets.revaluation_fair_value_required' });
    page.form.patchValue({ fairValue: 135_000, usefulLifeMonths: 0 });
    expect(page.inputOf()).toEqual({ problem: 'fixed_assets.revaluation_life_invalid' });
    page.form.patchValue({ usefulLifeMonths: 180, residualValue: 5_000, valuer: ' QA Tasadores ', valuerIndependent: true });
    expect(page.inputOf()).toEqual({
      input: {
        type: 'REVALUATION',
        date: '2026-01-15',
        reason: 'QA tasación',
        fairValue: 135_000,
        residualValue: 5_000,
        usefulLifeMonths: 180,
        valuer: 'QA Tasadores',
        valuerIndependent: true,
      },
    });
  });

  it('asks for the result account only when the server says the result takes a part, on the side it falls', async () => {
    const page = eventForm('REVALUATION');
    page.form.patchValue({ date: '2026-04-10', reason: 'QA tasación', fairValue: 135_000 });
    page.preview();
    // All of it to the surplus: nothing to ask.
    expect(page.counterShown()).toBe(false);
    expect(await searchOf(page)).toEqual(['acc-gain']);

    // A decrease beyond the surplus: the loss account, an expense.
    api['previewEvent'].mockReturnValue(of(assessment({ surplusChange: -26_250, resultChange: -5_000, resultAccountRequired: true })));
    page.form.patchValue({ fairValue: 100_000 });
    page.preview();
    expect(page.counterShown()).toBe(true);
    expect(await searchOf(page)).toEqual(['acc-loss']);
    page.save();
    expect(api['recordEvent']).not.toHaveBeenCalled();
    expect(page.problems()).toEqual([{ message: 'fixed_assets.revaluation_loss_account_required' }]);
    page.form.patchValue({ counterAccountId: 'acc-loss' });
    page.save();
    expect(api['recordEvent']).toHaveBeenCalledWith('fa-1', expect.objectContaining({ type: 'REVALUATION', fairValue: 100_000, counterAccountId: 'acc-loss' }));
  });

  it("an impairment of a revalued asset is previewed without the loss account: its surplus may take all of it", () => {
    api['get'].mockReturnValue(of(building({ revaluedOn: '2026-01-15', revaluationSurplus: 7_843.14, cost: 110_000, accumulatedDepreciation: 2_156.86 })));
    const page = eventForm('IMPAIRMENT');
    page.form.patchValue({ date: '2026-09-10', reason: 'QA incendio', recoverableAmount: 105_000 });
    expect(page.revalued()).toBe(true);
    expect(page.inputOf()).toEqual({ input: { type: 'IMPAIRMENT', date: '2026-09-10', reason: 'QA incendio', recoverableAmount: 105_000 } });
    api['previewEvent'].mockReturnValue(of(assessment({ type: 'IMPAIRMENT', surplusChange: -2_843.14, resultChange: 0, resultAccountRequired: false, revalued: true })));
    page.preview();
    expect(page.counterShown()).toBe(false);
    // At cost, the loss account is asked before anything else.
    api['get'].mockReturnValue(of(building()));
    const atCost = eventForm('IMPAIRMENT');
    atCost.form.patchValue({ date: '2026-09-10', reason: 'QA', recoverableAmount: 105_000 });
    expect(atCost.inputOf()).toEqual({ problem: 'fixed_assets.impairment_loss_account_required' });
    expect(atCost.counterShown()).toBe(true);
  });

  it('the asset page says how its class is carried, its surplus, and offers a revaluation', () => {
    api['get'].mockReturnValue(of(building({ revaluedOn: '2026-01-15', revaluationSurplus: 26_250, cost: 135_000, accumulatedDepreciation: 3_750 })));
    const fixture = TestBed.createComponent(FixedAssetPage);
    fixture.componentRef.setInput('id', 'fa-1');
    const page = fixture.componentInstance;
    page.ngOnInit();
    expect(page.revaluationModel()).toBe(true);
    expect(page.carrying()).toBe(131_250);
    api['get'].mockReturnValue(of(building({ category: { id: 'c', code: 'MAQ', name: 'Máquinas', nameTranslations: {}, measurementModel: 'COST', surplusTransfer: 'ON_DISPOSAL' } })));
    const atCost = TestBed.createComponent(FixedAssetPage);
    atCost.componentRef.setInput('id', 'fa-2');
    atCost.componentInstance.ngOnInit();
    expect(atCost.componentInstance.revaluationModel()).toBe(false);
  });

  it('revalues a class whole: a fair value for each asset, the gain and the loss to their own accounts', () => {
    const fixture = TestBed.createComponent(FixedAssetClassRevaluationPage);
    fixture.componentRef.setInput('id', 'cat-edif');
    const page = fixture.componentInstance;
    page.ngOnInit();
    expect(api['classMembers']).toHaveBeenCalledWith('cat-edif');
    expect(page.lines.length).toBe(2);
    expect(page.revaluationModel()).toBe(true);

    page.form.patchValue({ date: '2026-10-05', reason: 'QA tasación de bodegas', valuer: 'QA Tasadores', valuerIndependent: true });
    page.lines.at(0).patchValue({ fairValue: 18_000 });
    // Every asset of the class needs its fair value (IAS 16.36).
    expect(page.inputOf()).toEqual({ problem: 'fixed_assets.class_revaluation.fair_value_each' });
    page.lines.at(1).patchValue({ fairValue: 25_000, usefulLifeMonths: 30 });
    expect(page.inputOf()).toEqual({
      input: {
        date: '2026-10-05',
        reason: 'QA tasación de bodegas',
        valuer: 'QA Tasadores',
        valuerIndependent: true,
        assets: [
          { assetId: 'n', fairValue: 18_000 },
          { assetId: 's', fairValue: 25_000, usefulLifeMonths: 30 },
        ],
      },
    });

    api['previewClassRevaluation'].mockReturnValue(
      of({
        categoryId: 'cat-edif',
        date: '2026-10-05',
        assets: [
          { id: 'n', number: 'AF-n', name: 'QA-n', assessment: assessment({ surplusChange: 3_000, resultChange: 0 }) },
          { id: 's', number: 'AF-s', name: 'QA-s', assessment: assessment({ surplusChange: 0, resultChange: -2_000, resultAccountRequired: true }) },
        ],
        totals: { carryingBefore: 42_000, fairValue: 43_000, surplusChange: 3_000, resultChange: -2_000 },
        gainAccountRequired: false,
        lossAccountRequired: true,
      }),
    );
    page.preview();
    expect(page.assessmentOf('s')).toMatchObject({ resultChange: -2_000 });
    // The decrease reaches the result: the loss account first.
    page.save();
    expect(api['revalueClass']).not.toHaveBeenCalled();
    expect(page.problems()).toEqual([{ message: 'fixed_assets.revaluation_loss_account_required' }]);
    page.form.patchValue({ lossAccountId: 'acc-loss' });
    page.save();
    expect(api['revalueClass']).toHaveBeenCalledWith('cat-edif', expect.objectContaining({ lossAccountId: 'acc-loss', assets: expect.any(Array) }));
    expect(notifications['showSuccess']).toHaveBeenCalledWith('fixed_assets.class_revaluation.saved', { count: 2, code: 'EDIF' });
  });

  it("a run's detail shows the surplus realized only when one of its months realized any", () => {
    const charge = { fixedAssetId: 'fa-1', number: 'AF-1', name: 'x', periodEnd: '2026-01-31', amount: 1_250, accumulatedAfter: 1_250, bookValueAfter: 133_750, journalEntryId: 'je-1' };
    const run = (surplusTransfer: number) => ({
      id: 'run-1',
      periodEnd: '2026-01-31',
      trigger: 'MANUAL',
      fixedAsset: null,
      ranByUserId: null,
      ranByName: null,
      assetCount: 1,
      chargeCount: 1,
      total: 1_250,
      taxChargeCount: 0,
      taxTotal: 0,
      createdAt: '2026-02-01T00:00:00.000Z',
      charges: [{ ...charge, surplusTransfer }],
      entries: [],
      taxCharges: [],
    });
    for (const [transfer, shown] of [
      [250, true],
      [0, false],
    ] as const) {
      api['getRun'].mockReturnValue(of(run(transfer)));
      const fixture = TestBed.createComponent(DepreciationRunDetailPage);
      fixture.componentRef.setInput('id', 'run-1');
      fixture.componentInstance.ngOnInit();
      expect(fixture.componentInstance.realizesSurplus()).toBe(shown);
    }
  });
});
