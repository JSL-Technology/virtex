import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FixedAssetEventPage, partAccountsMissing } from './fixed-asset-event.page';
import { FixedAssetPage } from './fixed-asset.page';
import { TaxDepreciationPage } from './tax-depreciation.page';
import { FixedAsset, FixedAssetEvent, FixedAssetEventAssessment, FixedAssetsService } from '../data/fixed-assets.service';
import { NotificationService } from '../../../core/services/notification';
import { DialogService } from '../../../core/services/dialog.service';
import { ChartOfAccountsApiService } from '../../../core/api/chart-of-accounts.service';
import { BranchesService } from '../../../core/tenancy/branches.service';
import { ActiveOrganizationService } from '../../../core/tenancy/active-organization.service';
import { AuthService } from '../../../core/services/auth';
import { authServiceMock } from '../../../../testing/service-mocks';

/**
 * A part of an asset leaving, and an asset moving to another branch, on screen (audit 2026-11-07,
 * FINB-16): the form states the part one way — units, its cost, a share —, saving it asks the
 * server first whether it leaves at a gain or a loss so the account asked is the one needed, and a
 * stale preview is never saved on; a transfer needs only where it goes. The asset's page offers a
 * part's leaving to whoever may dispose of assets, and the tax report shows what parts took with
 * them only when one left.
 */
describe('fixed-asset partial disposals and transfers', () => {
  const asset = (overrides: Partial<FixedAsset> = {}): FixedAsset => ({
    id: 'fa-1',
    number: 'AF-2026-000007',
    name: 'QA-Sillas',
    description: null,
    branchId: 'br-north',
    acquisitionDate: '2025-01-01',
    inServiceDate: '2025-01-01',
    cost: 10_000,
    quantity: 100,
    transactionCurrency: null,
    transactionAmount: null,
    transactionRate: null,
    residualValue: 0,
    usefulLifeMonths: 50,
    depreciationMethod: 'STRAIGHT_LINE',
    decliningAnnualRate: null,
    depreciationConvention: 'FULL_MONTH',
    categoryId: null,
    category: null,
    taxBook: null,
    capitalizationMethod: 'POSTED',
    capitalizationEntryId: 'je-acq',
    capitalizationOffsetAccountId: 'acc-bank',
    bookValue: 7_600,
    accumulatedDepreciation: 2_400,
    accumulatedImpairment: 0,
    revaluedOn: null,
    revaluationSurplus: 0,
    revaluationDeficit: 0,
    disposalSurplusTransfer: 0,
    impairmentAccountId: null,
    openingAccumulatedDepreciation: 0,
    depreciatedThrough: '2025-12-31',
    status: 'IN_USE',
    assetAccountId: 'acc-equipment',
    accumulatedDepreciationAccountId: 'acc-accum',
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
    type: 'PARTIAL_DISPOSAL',
    date: '2026-01-15',
    carryingBefore: 7_600,
    amount: 2_500,
    carryingAfter: 5_700,
    costAfter: 7_500,
    accumulatedAfter: 1_800,
    lifeAfter: 50,
    residualAfter: 0,
    impairmentAfter: 0,
    carryingWithoutImpairment: null,
    reversalCap: null,
    fairValue: null,
    costChange: -2_500,
    accumulatedEliminated: 600,
    impairmentEliminated: 0,
    monthsElapsed: 12,
    surplusBefore: 0,
    surplusChange: 0,
    surplusAfter: 0,
    reversibleInResult: 0,
    resultChange: 100,
    deficitAfter: 0,
    resultAccountRequired: true,
    measurementModel: 'COST',
    revalued: false,
    fraction: 0.25,
    quantityAfter: 75,
    proceeds: 2_000,
    depreciationCharged: 0,
    partCarrying: 1_900,
    fromBranchId: null,
    toBranchId: null,
    transactionCurrency: null,
    transactionAmount: null,
    transactionRate: null,
    ...overrides,
  });
  const event = (overrides: Partial<FixedAssetEvent> = {}): FixedAssetEvent => ({
    id: 'ev-1',
    type: 'PARTIAL_DISPOSAL',
    date: '2026-01-15',
    amount: 2_500,
    recoverableAmount: null,
    fairValue: null,
    lifeExtensionMonths: 0,
    taxBasisIncrease: 0,
    transactionCurrency: null,
    transactionAmount: null,
    transactionRate: null,
    accountId: 'acc-equipment',
    capitalizationMethod: null,
    vendorBillId: null,
    sourceEntryId: null,
    counterAccountId: 'acc-gain',
    surplusAccountId: null,
    journalEntryId: 'je-part',
    journalEntryNumber: 'ACT-FIJOS-2026-000009',
    costBefore: 10_000,
    accumulatedBefore: 2_400,
    impairmentBefore: 0,
    residualBefore: 0,
    residualAfter: 0,
    lifeBefore: 50,
    lifeAfter: 50,
    carryingAfter: 5_700,
    costChange: -2_500,
    accumulatedEliminated: 600,
    impairmentEliminated: 0,
    surplusBefore: 0,
    surplusChange: 0,
    deficitBefore: 0,
    resultChange: 100,
    valuer: null,
    valuerIndependent: null,
    fraction: 0.25,
    quantityBefore: 100,
    quantityAfter: 75,
    proceeds: 2_000,
    cashAccountId: 'acc-bank',
    depreciationCharged: 0,
    taxBasisRemoved: 0,
    taxAccumulatedRemoved: 0,
    fromBranchId: null,
    toBranchId: null,
    reason: 'QA venta de sillas',
    createdByUserId: 'u-1',
    createdAt: '2026-01-15T12:00:00.000Z',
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
      previewEvent: jest.fn().mockReturnValue(of(assessment())),
      recordEvent: jest.fn().mockReturnValue(of(event())),
      voidEvent: jest.fn().mockReturnValue(of(event({ voidedAt: '2026-01-20T12:00:00.000Z', voidable: false }))),
      taxCategories: jest.fn().mockReturnValue(of(null)),
      taxDepreciation: jest.fn(),
    };
    notifications = { httpErrorMessage: jest.fn().mockReturnValue('el servidor dijo que no'), showHttpError: jest.fn(), showSuccess: jest.fn(), showError: jest.fn() };
    dialog = { confirm: jest.fn().mockResolvedValue(true), prompt: jest.fn().mockResolvedValue('QA eran otras') };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: FixedAssetsService, useValue: api },
        { provide: NotificationService, useValue: notifications },
        { provide: DialogService, useValue: dialog },
        { provide: ChartOfAccountsApiService, useValue: { searchAccounts: () => of([]), getAccountById: (id: string) => of({ id, code: '1', name: 'x' }) } },
        {
          provide: BranchesService,
          useValue: { hasBranches: () => true, branches: () => [], mine: () => ({ branches: [], closed: [], defaultBranchId: null }), label: () => null, ensureMine: () => Promise.resolve(), load: jest.fn() },
        },
        { provide: ActiveOrganizationService, useValue: { urlFor: (path: string) => path } },
        { provide: AuthService, useValue: authServiceMock({ permissions: ['fixed_assets:manage', 'fixed_assets:view', 'fixed_assets:dispose'] }) },
      ],
    });
    TestBed.overrideComponent(FixedAssetEventPage, { set: { template: '' } });
    TestBed.overrideComponent(FixedAssetPage, { set: { template: '' } });
    TestBed.overrideComponent(TaxDepreciationPage, { set: { template: '' } });
  });

  const formFor = (type: string) => {
    const fixture = TestBed.createComponent(FixedAssetEventPage);
    fixture.componentRef.setInput('id', 'fa-1');
    fixture.componentRef.setInput('type', type);
    fixture.componentInstance.ngOnInit();
    return fixture.componentInstance;
  };

  it('states the part one way — by units only for an asset of several —, and says what is wrong with it as the server would', () => {
    const page = formFor('PARTIAL_DISPOSAL');
    expect(page.eventType()).toBe('PARTIAL_DISPOSAL');
    expect(page.titleKey()).toBe('fixed_assets.events.title.partial_disposal');
    // A hundred chairs: by units first.
    expect(page.partMeasures()).toEqual(['units', 'cost', 'share']);
    expect(page.form.controls.partMeasure.value).toBe('units');
    page.form.patchValue({ date: '2026-01-15', reason: ' QA venta de sillas ', units: 100 });
    expect(page.inputOf()).toEqual({ problem: 'fixed_assets.partial_disposal_units_invalid', params: { quantity: expect.stringMatching(/^100$/) } });
    page.form.patchValue({ units: 25, proceeds: 2_000, cashAccountId: 'acc-bank' });
    expect(page.inputOf()).toEqual({
      input: { type: 'PARTIAL_DISPOSAL', date: '2026-01-15', reason: 'QA venta de sillas', units: 25, proceeds: 2_000, cashAccountId: 'acc-bank' },
    });
    // By its cost: below the asset's, whose cost the message names.
    page.form.patchValue({ partMeasure: 'cost', costPortion: 10_000 });
    expect(page.inputOf()).toEqual({ problem: 'fixed_assets.partial_disposal_cost_invalid', params: { cost: expect.stringMatching(/^10.000.00$/) } });
    page.form.patchValue({ costPortion: 2_500 });
    expect(page.inputOf()).toEqual({ input: expect.objectContaining({ costPortion: 2_500 }) });
    expect(page.inputOf()).not.toEqual({ input: expect.objectContaining({ units: expect.anything() }) });
    // As a share: a percentage typed, a fraction sent.
    page.form.patchValue({ partMeasure: 'share', sharePercent: 100 });
    expect(page.inputOf()).toEqual({ problem: 'fixed_assets.partial_disposal_fraction_invalid' });
    page.form.patchValue({ sharePercent: 33.333333 });
    expect(page.inputOf()).toEqual({ input: expect.objectContaining({ fraction: 0.33333333 }) });
    // Nothing received for it: no proceeds account sent, whatever was chosen.
    page.form.patchValue({ proceeds: 0 });
    expect(page.inputOf()).toEqual({ input: expect.not.objectContaining({ cashAccountId: expect.anything() }) });
    page.form.patchValue({ proceeds: -1 });
    expect(page.inputOf()).toEqual({ problem: 'fixed_assets.partial_disposal_proceeds_invalid' });
  });

  it('an asset of a single unit loses a part by its cost or a share, never by units', () => {
    api['get'].mockReturnValue(of(asset({ quantity: 1 })));
    const page = formFor('PARTIAL_DISPOSAL');
    expect(page.partMeasures()).toEqual(['cost', 'share']);
    expect(page.form.controls.partMeasure.value).toBe('cost');
  });

  it('saving previews first, then asks for the account the result needs — the gain’s, here — and records it', () => {
    const page = formFor('PARTIAL_DISPOSAL');
    page.form.patchValue({ date: '2026-01-15', reason: 'QA venta de sillas', units: 25, proceeds: 2_000 });
    page.save();
    expect(api['previewEvent']).toHaveBeenCalledWith('fa-1', expect.objectContaining({ type: 'PARTIAL_DISPOSAL', units: 25, proceeds: 2_000 }));
    expect(api['recordEvent']).not.toHaveBeenCalled();
    // Sold for 2 000, carried at 1 900: a gain — and where the 2 000 went.
    expect(page.problems()).toEqual([{ message: 'fixed_assets.proceeds_account_required' }, { message: 'fixed_assets.gain_account_required' }]);
    page.form.patchValue({ cashAccountId: 'acc-bank', gainAccountId: 'acc-gain' });
    // Choosing accounts changes nothing the preview worked out: it stands, and saving records.
    expect(page.assessment()).not.toBeNull();
    page.save();
    expect(api['previewEvent']).toHaveBeenCalledTimes(1);
    expect(api['recordEvent']).toHaveBeenCalledWith('fa-1', expect.objectContaining({ units: 25, cashAccountId: 'acc-bank', gainAccountId: 'acc-gain' }));
    expect(notifications['showSuccess']).toHaveBeenCalledWith('fixed_assets.events.saved', { number: 'AF-2026-000007' });
  });

  it('a preview goes stale when what it was worked out from changes — never saved on —, and a loss asks for the loss account', () => {
    const page = formFor('PARTIAL_DISPOSAL');
    page.form.patchValue({ date: '2026-01-15', reason: 'QA', units: 25, proceeds: 2_000, cashAccountId: 'acc-bank', gainAccountId: 'acc-gain' });
    page.preview();
    expect(page.assessment()).toMatchObject({ resultChange: 100 });
    page.form.patchValue({ proceeds: 1_000 });
    expect(page.assessment()).toBeNull();
    api['previewEvent'].mockReturnValue(of(assessment({ proceeds: 1_000, resultChange: -900 })));
    page.save();
    expect(api['previewEvent']).toHaveBeenCalledTimes(2);
    expect(page.problems()).toEqual([{ message: 'fixed_assets.loss_account_required' }]);
    expect(api['recordEvent']).not.toHaveBeenCalled();
    // Nothing for the result to take: no account asked.
    expect(partAccountsMissing({ type: 'PARTIAL_DISPOSAL', date: '2026-01-15', reason: 'QA', units: 1, proceeds: 0 }, assessment({ resultChange: 0 }))).toEqual([]);
  });

  it('a transfer needs only where it goes — not where it already is — and is not previewed', () => {
    const page = formFor('TRANSFER');
    expect(page.titleKey()).toBe('fixed_assets.events.title.transfer');
    page.form.patchValue({ date: '2026-02-15', reason: 'QA traslado', toBranchId: 'br-north' });
    expect(page.inputOf()).toEqual({ problem: 'fixed_assets.transfer_same_branch' });
    page.form.patchValue({ toBranchId: 'br-south' });
    expect(page.inputOf()).toEqual({ input: { type: 'TRANSFER', date: '2026-02-15', reason: 'QA traslado', toBranchId: 'br-south' } });
    // Out of every branch is a destination too.
    page.form.patchValue({ toBranchId: null });
    expect(page.inputOf()).toEqual({ input: expect.objectContaining({ toBranchId: null }) });
    page.save();
    expect(api['previewEvent']).not.toHaveBeenCalled();
    expect(api['recordEvent']).toHaveBeenCalledWith('fa-1', { type: 'TRANSFER', date: '2026-02-15', reason: 'QA traslado', toBranchId: null });
  });

  it('the asset page: a part’s leaving is voided by whoever may dispose of assets; a transfer, voided back, says so', async () => {
    const transfer = event({ id: 'ev-2', type: 'TRANSFER', amount: 0, fraction: null, quantityBefore: 75, quantityAfter: 75, journalEntryId: null, fromBranchId: 'br-north', toBranchId: 'br-south' });
    api['events'].mockReturnValue(of([event({ voidable: false }), transfer]));
    const fixture = TestBed.createComponent(FixedAssetPage);
    fixture.componentRef.setInput('id', 'fa-1');
    const page = fixture.componentInstance;
    page.ngOnInit();
    const [part, moved] = page.events();
    expect(page.voidPermissions(part)).toEqual(['fixed_assets:manage', 'fixed_assets:dispose']);
    expect(page.voidPermissions(moved)).toEqual(['fixed_assets:manage']);
    expect(page.unitsLeaving(part)).toBe(25);
    expect(page.unitsLeaving(event({ quantityBefore: 10.5, quantityAfter: 7.25 }))).toBe(3.25);
    await page.voidEvent(moved);
    expect(dialog['prompt']).toHaveBeenCalledWith(expect.objectContaining({ message: 'fixed_assets.events.void_transfer_message' }));
    expect(api['voidEvent']).toHaveBeenCalledWith('fa-1', 'ev-2', 'QA eran otras');
    await page.voidEvent(part);
    expect(dialog['prompt']).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'fixed_assets.events.void_message' }));
  });

  it('the tax report shows what parts took with them only when one left in the period', () => {
    const totals = { assets: 1, basis: 7_500, openingAccumulated: 2_400, deduction: 150, retired: 600, closingAccumulated: 1_950, taxValue: 5_550, accountingDepreciation: 150, accountingCarrying: 5_550, difference: 0 };
    const fixture = TestBed.createComponent(TaxDepreciationPage);
    const page = fixture.componentInstance;
    page.report.set({ from: '2026-01', to: '2026-01', totals, byTaxCategory: [], assets: { rows: [], page: 1, pageSize: 100, total: 0, hasMore: false } } as never);
    expect(page.retiredShown()).toBe(true);
    page.report.set({ from: '2026-01', to: '2026-01', totals: { ...totals, retired: 0, closingAccumulated: 2_550 }, byTaxCategory: [], assets: { rows: [], page: 1, pageSize: 100, total: 0, hasMore: false } } as never);
    expect(page.retiredShown()).toBe(false);
  });
});
