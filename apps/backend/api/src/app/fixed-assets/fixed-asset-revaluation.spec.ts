import { setCompanySettings } from '../common/database/testing/company-settings';
import { numberSeriesFor } from '../shared/number-series/number-series.testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { FixedAssetsService } from './fixed-assets.service';
import { FixedAssetCapitalizationService } from './capitalization.service';
import { FixedAssetCategoriesService } from './fixed-asset-categories.service';
import { FixedAssetEventsService } from './fixed-asset-events.service';
import { TaxBookService } from './tax-book.service';
import { DepreciationService } from './depreciation.service';
import { AssetPostingService } from './asset-posting.service';
import { DepreciationRunTrigger } from './entities/fixed-asset-depreciation-run.entity';
import { DepreciationMethod, FixedAsset, FixedAssetCapitalization } from './entities/fixed-asset.entity';
import { FixedAssetCategory, MeasurementModel, SurplusTransfer } from './entities/fixed-asset-category.entity';
import { FixedAssetEventType } from './entities/fixed-asset-event.entity';
import { CreateFixedAssetDto } from './dto/fixed-asset.dto';
import { I18nService } from '../i18n/i18n.service';
import { LedgerNarrativeService } from '../journal-entries/ledger-narrative.service';
import { JournalLookupService } from '../journal-entries/services/journal-lookup.service';
import { Journal } from '../journal-entries/entities/journal.entity';
import { JournalEntry } from '../journal-entries/entities/journal-entry.entity';
import { JournalEntryAttachment } from '../journal-entries/entities/journal-entry-attachment.entity';
import { JournalEntriesService } from '../journal-entries/journal-entries.service';
import { JournalEntryNumberingService } from '../journal-entries/journal-entry-numbering.service';
import { Ledger } from '../accounting/entities/ledger.entity';
import { AccountingPeriod, PeriodStatus } from '../accounting/entities/accounting-period.entity';
import { Account } from '../chart-of-accounts/entities/account.entity';
import { AccountCategory, AccountNature, AccountType } from '../chart-of-accounts/enums/account-enums';
import { SchedulerLockService } from '../shared/scheduler/scheduler-lock.service';
import { testExchangeRateResolver } from '../currencies/exchange-rate-resolver.testing';
import { resolvePaging } from '../common/pagination';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { SYSTEM_JOURNALS } from '../contracts/ledger-posting/system-journals';

/**
 * The revaluation model (IAS 16.31-42; audit 2026-11-07, FINB-16), on a real database and the real
 * ledger: a class carried at fair value; a revaluation eliminating the depreciation against the cost
 * (16.35(b)); an increase to the asset's surplus, a decrease against it first and the rest to the
 * result (16.39-40), a later increase reversing in the result first what the result took — less
 * what the depreciation since gave back —; the first revaluation of an asset impaired at cost
 * reversing in the result only what a reversal could (IAS 36.117); an impairment of a revalued asset
 * against its surplus, its reversal back to the result first (IAS 36.60-61, 36.119-120); the surplus
 * realized month by month or on disposal (16.41); the whole class at once (16.36); the declining
 * balance's year after a revaluation; the void; the reconciliation and the tax report on any day.
 */
describeWithDb('fixed-asset revaluation (IAS 16.31-42)', () => {
  jest.setTimeout(300_000);

  let db: AppRoleHarness;
  let posting: AssetPostingService;
  let assets: FixedAssetsService;
  let categories: FixedAssetCategoriesService;
  let events: FixedAssetEventsService;
  let capitalization: FixedAssetCapitalizationService;
  let depreciation: DepreciationService;
  let taxBooks: TaxBookService;
  let organizationId: string;
  const account: Record<string, string> = {};
  const ACTOR = '11111111-1111-4111-8111-111111111111';
  const MANUAL = { trigger: DepreciationRunTrigger.MANUAL, ranByUserId: ACTOR } as const;


  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'asset-revaluation');
    await db.admin.query(`UPDATE organizations SET country = 'DO', books_language = 'es' WHERE id = $1`, [organizationId]);
    const entries = new JournalEntriesService(
      db.uow.getRepository(JournalEntry),
      db.uow.getRepository(JournalEntryAttachment),
      db.uow,
      {} as never,
      {} as never,
      { startApprovalProcess: jest.fn().mockResolvedValue(null), announcePending: jest.fn() } as never,
      new EventEmitter2(),
      { enforceLimit: jest.fn().mockResolvedValue(undefined) } as never,
      new JournalEntryNumberingService(numberSeriesFor(db.uow)),
      { recordChangesWithin: jest.fn().mockResolvedValue(undefined) } as never,
      testExchangeRateResolver(db.uow),
    );
    posting = new AssetPostingService(entries);
    const lookup = new JournalLookupService(db.uow.getRepository(Journal));
    const i18n = new I18nService();
    const narrative = new LedgerNarrativeService(i18n);
    taxBooks = new TaxBookService(db.uow, i18n);
    depreciation = new DepreciationService(posting, new SchedulerLockService(db.uow), db.uow, lookup, taxBooks);
    capitalization = new FixedAssetCapitalizationService(db.uow, posting, lookup, narrative, testExchangeRateResolver(db.uow));
    assets = new FixedAssetsService(db.uow.getRepository(FixedAsset), db.uow, posting, lookup, depreciation, taxBooks, i18n, capitalization, numberSeriesFor(db.uow));
    categories = new FixedAssetCategoriesService(db.uow);
    events = new FixedAssetEventsService(db.uow, posting, lookup, depreciation, taxBooks, capitalization, narrative);

    await db.admin.getRepository(Ledger).save(
      db.uow.getRepository(Ledger).create({ organizationId, name: 'Libro principal', currency: 'DOP', isDefault: true, isActive: true }),
    );
    await db.admin.getRepository(Journal).save(
      Object.values(SYSTEM_JOURNALS).map((journal) => ({ organizationId, code: journal.code, name: journal.code, type: journal.type })),
    );
    const periods = [];
    for (let index = 0; index < 30; index++) {
      const start = new Date(Date.UTC(2024, 6 + index, 1));
      const end = new Date(Date.UTC(2024, 7 + index, 0));
      periods.push({
        organizationId,
        name: start.toISOString().slice(0, 7),
        startDate: start.toISOString().slice(0, 10) as unknown as Date,
        endDate: end.toISOString().slice(0, 10) as unknown as Date,
        status: PeriodStatus.OPEN,
      });
    }
    await db.admin.getRepository(AccountingPeriod).save(periods);
    const make = async (key: string, code: string, type: AccountType, category: AccountCategory, nature: AccountNature) => {
      const saved = await db.admin.getRepository(Account).save(
        db.uow.getRepository(Account).create({ effectiveFrom: '2000-01-01', organizationId, code, name: { es: key }, type, category, nature, isPostable: true, isActive: true }),
      );
      account[key] = saved.id;
    };
    await make('bank', '1102', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT);
    await make('building', '1503', AccountType.ASSET, AccountCategory.NON_CURRENT_ASSET, AccountNature.DEBIT);
    await make('accumulated', '1591', AccountType.ASSET, AccountCategory.NON_CURRENT_ASSET, AccountNature.CREDIT);
    await make('impairment', '1593', AccountType.ASSET, AccountCategory.NON_CURRENT_ASSET, AccountNature.CREDIT);
    await make('surplus', '3301', AccountType.EQUITY, AccountCategory.OWNERS_EQUITY, AccountNature.CREDIT);
    await make('otherSurplus', '3302', AccountType.EQUITY, AccountCategory.OWNERS_EQUITY, AccountNature.CREDIT);
    await make('retained', '3401', AccountType.EQUITY, AccountCategory.RETAINED_EARNINGS, AccountNature.CREDIT);
    await make('revaluationGain', '4903', AccountType.REVENUE, AccountCategory.NON_OPERATING_REVENUE, AccountNature.CREDIT);
    await make('reversalIncome', '4902', AccountType.REVENUE, AccountCategory.NON_OPERATING_REVENUE, AccountNature.CREDIT);
    await make('depreciation', '5201', AccountType.EXPENSE, AccountCategory.OPERATING_EXPENSE, AccountNature.DEBIT);
    await make('disposalLoss', '5901', AccountType.EXPENSE, AccountCategory.NON_OPERATING_EXPENSE, AccountNature.DEBIT);
    await make('impairmentLoss', '5902', AccountType.EXPENSE, AccountCategory.NON_OPERATING_EXPENSE, AccountNature.DEBIT);
    await make('revaluationLoss', '5903', AccountType.EXPENSE, AccountCategory.NON_OPERATING_EXPENSE, AccountNature.DEBIT);
    // No retained earnings account yet: a class that transfers its surplus as it is used must say so.
    await setCompanySettings(db.admin, organizationId, { baseCurrency: 'DOP', defaultDepreciationExpenseAccountId: account['depreciation'], defaultAccumulatedDepreciationAccountId: account['accumulated'] });
  });

  afterAll(async () => {
    if (!db?.admin.isInitialized) return;
    await deleteTestOrganizations(db?.admin, organizationId);
    await db?.close();
  });

  const setRetainedEarnings = (accountId: string | null) =>
    setCompanySettings(db.admin, organizationId, { defaultRetainedEarningsAccountId: accountId });
  const klass = (code: string, transfer: SurplusTransfer, model = MeasurementModel.REVALUATION) =>
    categories.create(
      {
        code,
        name: `QA-${code}`,
        usefulLifeMonths: 120,
        depreciationMethod: DepreciationMethod.STRAIGHT_LINE,
        depreciationConvention: 'FULL_MONTH',
        assetAccountId: account['building'],
        accumulatedDepreciationAccountId: account['accumulated'],
        impairmentAccountId: account['impairment'],
        measurementModel: model,
        revaluationSurplusAccountId: model === MeasurementModel.REVALUATION ? account['surplus'] : null,
        surplusTransfer: transfer,
      },
      organizationId,
    );
  const register = (category: FixedAssetCategory, dto: Partial<CreateFixedAssetDto> & Pick<CreateFixedAssetDto, 'name' | 'cost'>) =>
    assets.create(
      {
        categoryId: category.id,
        acquisitionDate: '2025-01-01',
        usefulLifeMonths: 120,
        depreciationMethod: DepreciationMethod.STRAIGHT_LINE,
        depreciationConvention: 'FULL_MONTH',
        assetAccountId: account['building'],
        accumulatedDepreciationAccountId: account['accumulated'],
        impairmentAccountId: account['impairment'],
        capitalization: { method: FixedAssetCapitalization.POSTED, offsetAccountId: account['bank'] },
        ...dto,
      },
      organizationId,
      ACTOR,
    ) as Promise<FixedAsset>;
  const run = (through: string) => depreciation.runMonthlyDepreciation(organizationId, through, MANUAL);
  const reload = (id: string) => db.uow.getRepository(FixedAsset).findOneByOrFail({ id });
  // Debits first, largest first, then credits largest first — as numbers, not as the text they are read as.
  const linesOf = async (entryId: string) =>
    (
      await db.admin.query<Array<{ account_id: string; debit: string; credit: string }>>(
        `SELECT "account_id", "debit"::text AS debit, "credit"::text AS credit FROM "journal_entry_lines" WHERE "journal_entry_id" = $1`,
        [entryId],
      )
    )
      .map((line): [string, number, number] => [line.account_id, Number(line.debit), Number(line.credit)])
      .sort((a, b) => b[1] - a[1] || b[2] - a[2]);
  const rowOf = async (assetId: string, periodEnd: string) => {
    const [row] = await db.admin.query<Array<{ amount: string; surplus_transfer: string; deficit_released: string; journal_entry_id: string }>>(
      `SELECT "amount"::text, "surplus_transfer"::text, "deficit_released"::text, "journal_entry_id" FROM "fixed_asset_depreciations" WHERE "fixed_asset_id" = $1 AND "period_end" = $2`,
      [assetId, periodEnd],
    );
    return row ? { amount: Number(row.amount), surplusTransfer: Number(row.surplus_transfer), deficitReleased: Number(row.deficit_released), entryId: row.journal_entry_id } : null;
  };
  const revalue = (fairValue: number, date: string, extra: Record<string, unknown> = {}) => ({
    type: FixedAssetEventType.REVALUATION,
    date,
    reason: 'QA tasación',
    fairValue,
    valuer: 'QA Tasadores',
    valuerIndependent: true,
    ...extra,
  });

  let onUse: FixedAssetCategory;
  let onDisposal: FixedAssetCategory;
  let building: FixedAsset;
  let shed: FixedAsset;

  it('a class is carried at fair value only with an equity account for its surplus', () =>
    db.asTenant(organizationId, async () => {
      await expect(
        categories.create({ code: 'QA-SIN', name: 'QA sin cuenta', measurementModel: MeasurementModel.REVALUATION }, organizationId),
      ).rejects.toMatchObject({ messageKey: 'fixed_assets.revaluation_surplus_account_required' });
      await expect(
        categories.create({ code: 'QA-ACT', name: 'QA cuenta de activo', measurementModel: MeasurementModel.REVALUATION, revaluationSurplusAccountId: account['bank'] }, organizationId),
      ).rejects.toMatchObject({ messageKey: 'fixed_assets.revaluation_surplus_account_not_equity', params: { code: '1102' } });
      onUse = await klass('EDIF', SurplusTransfer.ON_USE);
      onDisposal = await klass('GALP', SurplusTransfer.ON_DISPOSAL);
      expect(onUse).toMatchObject({ measurementModel: 'REVALUATION', revaluationSurplusAccountId: account['surplus'], surplusTransfer: 'ON_USE' });
      // An asset of a class at cost is not revalued.
      const atCost = await klass('MAQ', SurplusTransfer.ON_DISPOSAL, MeasurementModel.COST);
      expect(atCost.revaluationSurplusAccountId).toBeNull();
      const machine = await register(atCost, { name: 'QA-Máquina', cost: 12_000 });
      await run('2025-12-31');
      await expect(events.preview(machine.id, revalue(15_000, '2026-01-10'), organizationId)).rejects.toMatchObject({ messageKey: 'fixed_assets.revaluation_needs_model' });
    }));

  it('an increase: depreciation eliminated against the cost, the fair value carried, the change to the surplus — and realized month by month', () =>
    db.asTenant(organizationId, async () => {
      building = await register(onUse, { name: 'QA-Edificio', cost: 120_000 });
      await run('2025-12-31');
      expect(await reload(building.id)).toMatchObject({ accumulatedDepreciation: 12_000, bookValue: 108_000 });

      // The class moves its surplus to retained earnings as the asset is used: there must be an account for it.
      await expect(events.record(building.id, revalue(135_000, '2026-01-15'), organizationId, ACTOR)).rejects.toMatchObject({
        messageKey: 'fixed_assets.retained_earnings_account_required',
      });
      await setRetainedEarnings(account['retained']);
      expect(await events.preview(building.id, revalue(135_000, '2026-01-15'), organizationId)).toMatchObject({
        carryingBefore: 108_000,
        amount: 27_000,
        fairValue: 135_000,
        costAfter: 135_000,
        accumulatedAfter: 0,
        accumulatedEliminated: 12_000,
        costChange: 15_000,
        surplusChange: 27_000,
        resultChange: 0,
        surplusAfter: 27_000,
        resultAccountRequired: false,
        monthsElapsed: 12,
        measurementModel: 'REVALUATION',
        revalued: false,
      });
      const up = await events.record(building.id, revalue(135_000, '2026-01-15'), organizationId, ACTOR);
      expect(up).toMatchObject({ type: 'REVALUATION', fairValue: 135_000, surplusChange: 27_000, resultChange: 0, counterAccountId: null, surplusAccountId: account['surplus'], valuer: 'QA Tasadores', valuerIndependent: true });
      // The gross amount out from where it was measured, the fair value in on the day (16.35(b)).
      expect(await linesOf(up.journalEntryId as string)).toEqual([
        [account['building'], 135_000, 0],
        [account['accumulated'], 12_000, 0],
        [account['building'], 0, 120_000],
        [account['surplus'], 0, 27_000],
      ]);
      const originOf = (date: string) =>
        db.admin.query<Array<{ origin_date: string | null }>>(
          `SELECT "origin_date"::text FROM "journal_entry_lines" WHERE "journal_entry_id" = $1 AND "account_id" = $2 AND "debit" > 0`,
          [up.journalEntryId, account['building']],
        ).then((rows) => expect(rows[0]?.origin_date).toBe(date));
      await originOf('2026-01-15');
      expect(await reload(building.id)).toMatchObject({ cost: 135_000, accumulatedDepreciation: 0, bookValue: 135_000, revaluationSurplus: 27_000, revaluedOn: '2026-01-15' });

      // 135 000 over the 108 months left: 1 250; the surplus over them, 250 a month, to retained earnings in the same entry.
      const january = await run('2026-01-31');
      // The machine at cost is charged its 100 alongside; only the building realizes a surplus.
      expect(january).toMatchObject({ total: 1_350, surplusTransfer: 250 });
      expect(january.assets).toContainEqual(expect.objectContaining({ id: building.id, months: 1, amount: 1_250, surplusTransfer: 250 }));
      const row = await rowOf(building.id, '2026-01-31');
      expect(row).toMatchObject({ amount: 1_250, surplusTransfer: 250 });
      expect(await linesOf(row!.entryId)).toEqual(
        expect.arrayContaining([
          [account['depreciation'], 1_250, 0],
          [account['surplus'], 250, 0],
          [account['accumulated'], 0, 1_250],
          [account['retained'], 0, 250],
        ]),
      );
      // The charge consumes the value measured at the revaluation (IAS 29.18); the machine's, its cost.
      const origins = await db.admin.query<Array<{ origin: string; debit: string }>>(
        `SELECT "origin_date"::text AS origin, "debit"::text AS debit FROM "journal_entry_lines" WHERE "journal_entry_id" = $1 AND "account_id" = $2`,
        [row!.entryId, account['depreciation']],
      );
      expect(origins.map((line) => [Number(line.debit), line.origin]).sort((a, b) => Number(b[0]) - Number(a[0]))).toEqual([
        [1_250, '2026-01-15'],
        [100, '2025-01-01'],
      ]);
      await run('2026-03-31');
      expect(await reload(building.id)).toMatchObject({ accumulatedDepreciation: 3_750, revaluationSurplus: 26_250 });
    }));

  it('a decrease uses the surplus first and the rest goes to the result; an increase later reverses there first what is left of it', () =>
    db.asTenant(organizationId, async () => {
      // Carrying 131 250; a fair value of 100 000 takes the 26 250 of surplus and 5 000 from the result.
      const down = revalue(100_000, '2026-04-10');
      expect(await events.preview(building.id, down, organizationId)).toMatchObject({
        amount: 31_250,
        surplusChange: -26_250,
        resultChange: -5_000,
        surplusAfter: 0,
        deficitAfter: 5_000,
        resultAccountRequired: true,
      });
      await expect(events.record(building.id, down, organizationId, ACTOR)).rejects.toMatchObject({ messageKey: 'fixed_assets.revaluation_loss_account_required' });
      await expect(events.record(building.id, { ...down, counterAccountId: account['surplus'] }, organizationId, ACTOR)).rejects.toMatchObject({
        messageKey: 'fixed_assets.event_counter_is_register_account',
      });
      const decrease = await events.record(building.id, { ...down, counterAccountId: account['revaluationLoss'] }, organizationId, ACTOR);
      expect(await linesOf(decrease.journalEntryId as string)).toEqual([
        [account['building'], 100_000, 0],
        [account['surplus'], 26_250, 0],
        [account['revaluationLoss'], 5_000, 0],
        [account['accumulated'], 3_750, 0],
        [account['building'], 0, 135_000],
      ]);
      expect(await reload(building.id)).toMatchObject({ cost: 100_000, revaluationSurplus: 0, revaluationDeficit: 5_000 });

      // Each month on the lower value charges less: 100 000 over 105 months, and gives back that share of the 5 000.
      await run('2026-06-30');
      expect(await rowOf(building.id, '2026-04-30')).toMatchObject({ amount: 952.38, surplusTransfer: 0, deficitReleased: 47.62 });
      // 5 000 × 102 / 105 is left to reverse in the result.
      expect(await reload(building.id)).toMatchObject({ accumulatedDepreciation: 2_857.14, revaluationDeficit: 4_857.14 });

      const up = revalue(110_000, '2026-07-05', { counterAccountId: account['revaluationGain'] });
      expect(await events.preview(building.id, up, organizationId)).toMatchObject({
        carryingBefore: 97_142.86,
        amount: 12_857.14,
        reversibleInResult: 4_857.14,
        resultChange: 4_857.14,
        surplusChange: 8_000,
        deficitAfter: 0,
        surplusAfter: 8_000,
      });
      const increase = await events.record(building.id, up, organizationId, ACTOR);
      expect(await linesOf(increase.journalEntryId as string)).toEqual([
        [account['building'], 110_000, 0],
        [account['accumulated'], 2_857.14, 0],
        [account['building'], 0, 100_000],
        [account['surplus'], 0, 8_000],
        [account['revaluationGain'], 0, 4_857.14],
      ]);

      // Voided while nothing was charged since: everything back as it was before it, the entry reversed.
      const voided = await events.void(building.id, increase.id, 'QA tasación repetida', organizationId, ACTOR);
      expect(voided.voidJournalEntryNumber).toEqual(expect.any(String));
      expect(await reload(building.id)).toMatchObject({
        cost: 100_000,
        accumulatedDepreciation: 2_857.14,
        revaluationSurplus: 0,
        revaluationDeficit: 4_857.14,
        revaluedOn: '2026-04-10',
        bookValue: 97_142.86,
      });
      const again = await events.record(building.id, up, organizationId, ACTOR);
      expect(again).toMatchObject({ resultChange: 4_857.14, surplusChange: 8_000 });
    }));

  it('an impairment of a revalued asset takes its surplus first; its reversal goes back to the result first, the rest to the surplus', () =>
    db.asTenant(organizationId, async () => {
      // 110 000 over the 102 months left: 1 078.43, and 8 000 / 102 of the surplus realized each month.
      await run('2026-08-31');
      expect(await rowOf(building.id, '2026-07-31')).toMatchObject({ amount: 1_078.43, surplusTransfer: 78.43 });
      expect(await reload(building.id)).toMatchObject({ accumulatedDepreciation: 2_156.86, revaluationSurplus: 7_843.14 });

      const impairment = { type: FixedAssetEventType.IMPAIRMENT, date: '2026-09-10', reason: 'QA incendio', recoverableAmount: 95_000 };
      expect(await events.preview(building.id, impairment, organizationId)).toMatchObject({
        amount: 12_843.14,
        surplusChange: -7_843.14,
        resultChange: -5_000,
        resultAccountRequired: true,
        revalued: true,
      });
      const loss = await events.record(building.id, { ...impairment, counterAccountId: account['impairmentLoss'] }, organizationId, ACTOR);
      expect(await linesOf(loss.journalEntryId as string)).toEqual([
        [account['surplus'], 7_843.14, 0],
        [account['impairmentLoss'], 5_000, 0],
        [account['impairment'], 0, 12_843.14],
      ]);
      expect(await reload(building.id)).toMatchObject({ accumulatedImpairment: 12_843.14, revaluationSurplus: 0, revaluationDeficit: 5_000 });

      const reversal = { type: FixedAssetEventType.IMPAIRMENT_REVERSAL, date: '2026-09-20', reason: 'QA reparado', recoverableAmount: 104_000, counterAccountId: account['reversalIncome'] };
      expect(await events.preview(building.id, reversal, organizationId)).toMatchObject({
        amount: 9_000,
        reversalCap: 12_843.14,
        resultChange: 5_000,
        surplusChange: 4_000,
        surplusAfter: 4_000,
        deficitAfter: 0,
      });
      const back = await events.record(building.id, reversal, organizationId, ACTOR);
      expect(await linesOf(back.journalEntryId as string)).toEqual([
        [account['impairment'], 9_000, 0],
        [account['reversalIncome'], 0, 5_000],
        [account['surplus'], 0, 4_000],
      ]);

      // Both voided, latest first: the surplus and the deficit back as each found them.
      await events.void(building.id, back.id, 'QA', organizationId, ACTOR);
      expect(await reload(building.id)).toMatchObject({ accumulatedImpairment: 12_843.14, revaluationSurplus: 0, revaluationDeficit: 5_000 });
      await events.void(building.id, loss.id, 'QA', organizationId, ACTOR);
      expect(await reload(building.id)).toMatchObject({ accumulatedImpairment: 0, revaluationSurplus: 7_843.14, revaluationDeficit: 0, bookValue: 107_843.14 });
    }));

  it('the first revaluation of an asset impaired at cost reverses in the result only what a reversal of the impairment could (IAS 36.117)', () =>
    db.asTenant(organizationId, async () => {
      shed = await register(onDisposal, { name: 'QA-Galpón', cost: 60_000, usefulLifeMonths: 60 });
      await run('2025-06-30');
      await events.record(
        shed.id,
        { type: FixedAssetEventType.IMPAIRMENT, date: '2025-07-10', reason: 'QA inundación', recoverableAmount: 42_000, counterAccountId: account['impairmentLoss'] },
        organizationId,
        ACTOR,
      );
      await run('2026-03-31');
      // 6 000 at cost, 777.78 a month for nine months after: 13 000; carrying 35 000. Never impaired it
      // would carry 45 000: of the 12 000, the lower depreciation gave back 2 000.
      expect(await reload(shed.id)).toMatchObject({ accumulatedDepreciation: 13_000, accumulatedImpairment: 12_000, bookValue: 35_000 });
      const first = revalue(50_000, '2026-04-08', { counterAccountId: account['revaluationGain'] });
      expect(await events.preview(shed.id, first, organizationId)).toMatchObject({
        carryingBefore: 35_000,
        carryingWithoutImpairment: 45_000,
        reversibleInResult: 10_000,
        resultChange: 10_000,
        surplusChange: 5_000,
        impairmentEliminated: 12_000,
        accumulatedEliminated: 13_000,
      });
      const revaluation = await events.record(shed.id, first, organizationId, ACTOR);
      expect(await linesOf(revaluation.journalEntryId as string)).toEqual([
        [account['building'], 50_000, 0],
        [account['accumulated'], 13_000, 0],
        [account['impairment'], 12_000, 0],
        [account['building'], 0, 60_000],
        [account['revaluationGain'], 0, 10_000],
        [account['surplus'], 0, 5_000],
      ]);
      expect(await reload(shed.id)).toMatchObject({ cost: 50_000, accumulatedDepreciation: 0, accumulatedImpairment: 0, revaluationSurplus: 5_000, revaluationDeficit: 0 });
    }));

  it('a disposal moves what is left of the surplus to retained earnings, never through the result', () =>
    db.asTenant(organizationId, async () => {
      // A class that keeps it until the asset leaves: the month charged before transfers nothing.
      const sold = await assets.dispose(
        shed.id,
        { disposalDate: '2026-05-20', salePrice: 48_000, disposalReason: 'QA venta', cashAccountId: account['bank'], lossOnDisposalAccountId: account['disposalLoss'] },
        organizationId,
        ACTOR,
      );
      expect(await rowOf(shed.id, '2026-04-30')).toMatchObject({ amount: 1_111.11, surplusTransfer: 0 });
      expect(await linesOf(sold.disposalJournalEntryId as string)).toEqual(
        expect.arrayContaining([
          [account['bank'], 48_000, 0],
          [account['accumulated'], 1_111.11, 0],
          [account['disposalLoss'], 888.89, 0],
          [account['surplus'], 5_000, 0],
          [account['building'], 0, 50_000],
          [account['retained'], 0, 5_000],
        ]),
      );
      expect(await reload(shed.id)).toMatchObject({ revaluationSurplus: 0, disposalSurplusTransfer: 5_000 });
    }));

  it('a class is revalued whole (IAS 16.36): every asset in use, on one day, all of them or none', () =>
    db.asTenant(organizationId, async () => {
      const warehouses = await klass('BODEGA', SurplusTransfer.ON_DISPOSAL);
      const north = await register(warehouses, { name: 'QA-Bodega Norte', cost: 24_000, acquisitionDate: '2026-01-01', usefulLifeMonths: 24 });
      const south = await register(warehouses, { name: 'QA-Bodega Sur', cost: 36_000, acquisitionDate: '2026-01-01', usefulLifeMonths: 36 });
      await run('2026-09-30');
      const members = await events.classMembers(warehouses.id, organizationId);
      expect(members.map((member) => [member.number, member.carrying])).toEqual([
        [north.number, 15_000],
        [south.number, 27_000],
      ]);
      const request = {
        date: '2026-10-05',
        reason: 'QA tasación de bodegas',
        valuer: 'QA Tasadores',
        valuerIndependent: true,
        gainAccountId: account['revaluationGain'],
        lossAccountId: account['revaluationLoss'],
        assets: [
          { assetId: north.id, fairValue: 18_000 },
          { assetId: south.id, fairValue: 25_000 },
        ],
      };
      await expect(events.revalueClass(warehouses.id, { ...request, assets: [request.assets[0]] }, organizationId, ACTOR)).rejects.toMatchObject({
        messageKey: 'fixed_assets.class_revaluation_incomplete',
        params: { count: 1, numbers: south.number },
      });
      await expect(events.revalueClass(warehouses.id, { ...request, assets: [...request.assets, { assetId: building.id, fairValue: 1 }] }, organizationId, ACTOR)).rejects.toMatchObject({
        messageKey: 'fixed_assets.class_revaluation_not_member',
      });
      await expect(events.classMembers(onUse.id, organizationId)).resolves.toHaveLength(1);
      // All of them or none: one refused, the other is not recorded either.
      await expect(
        events.revalueClass(warehouses.id, { ...request, assets: [request.assets[0], { ...request.assets[1], usefulLifeMonths: 0 }] }, organizationId, ACTOR),
      ).rejects.toMatchObject({ messageKey: 'fixed_assets.revaluation_life_invalid' });
      expect(await events.list(north.id, organizationId)).toEqual([]);
      expect(await reload(north.id)).toMatchObject({ cost: 24_000, revaluedOn: null });
      const preview = await events.previewClass(warehouses.id, request, organizationId);
      expect(preview.totals).toEqual({ carryingBefore: 42_000, fairValue: 43_000, surplusChange: 3_000, resultChange: -2_000 });
      // The south warehouse's decrease reaches the result; nothing reverses an earlier one.
      expect(preview).toMatchObject({ gainAccountRequired: false, lossAccountRequired: true });
      const recorded = await events.revalueClass(warehouses.id, request, organizationId, ACTOR);
      // Each to the account its direction names: the decrease to the loss account, the increase to none.
      expect(recorded.map((event) => [event.surplusChange, event.resultChange, event.counterAccountId])).toEqual([
        [3_000, 0, null],
        [0, -2_000, account['revaluationLoss']],
      ]);
      expect(await reload(north.id)).toMatchObject({ cost: 18_000, revaluationSurplus: 3_000, revaluedOn: '2026-10-05' });
      expect(await reload(south.id)).toMatchObject({ cost: 25_000, revaluationDeficit: 2_000 });
    }));

  it('a declining balance after a revaluation runs its year on the revalued amount', () =>
    db.asTenant(organizationId, async () => {
      const plant = await klass('PLANTA', SurplusTransfer.ON_DISPOSAL);
      const boiler = await register(plant, {
        name: 'QA-Caldera',
        cost: 40_000,
        depreciationMethod: DepreciationMethod.DECLINING_BALANCE,
        decliningAnnualRate: 0.25,
      });
      await run('2026-03-31');
      // 10 000 in 2025; 7 500 a year on the 30 000 left in 2026, 1 875 by March.
      expect(await reload(boiler.id)).toMatchObject({ accumulatedDepreciation: 11_875 });
      await events.record(boiler.id, revalue(36_000, '2026-04-05'), organizationId, ACTOR);
      await run('2026-04-30');
      // A quarter a year of the 36 000 the year now stands on: 750 a month — not of 37 875.
      expect(await rowOf(boiler.id, '2026-04-30')).toMatchObject({ amount: 750 });
    }));

  it('a class keeps its surplus account, and its model, while an asset of it stands on them', () =>
    db.asTenant(organizationId, async () => {
      await expect(categories.update(onUse.id, { measurementModel: MeasurementModel.COST }, organizationId)).rejects.toMatchObject({
        messageKey: 'fixed_assets.category_revalued_assets',
        params: { count: 1 },
      });
      await expect(categories.update(onUse.id, { revaluationSurplusAccountId: account['otherSurplus'] }, organizationId)).rejects.toMatchObject({
        messageKey: 'fixed_assets.category_surplus_account_locked',
      });
      // Its policy for what is left may change, from the next month on.
      await expect(categories.update(onUse.id, { surplusTransfer: SurplusTransfer.ON_DISPOSAL }, organizationId)).resolves.toMatchObject({ surplusTransfer: 'ON_DISPOSAL' });
      await categories.update(onUse.id, { surplusTransfer: SurplusTransfer.ON_USE }, organizationId);
      // A revalued asset moves only to a class carried the same way, into the same account.
      const atCost = (await categories.findAll(organizationId)).find((category) => category.code === 'MAQ') as FixedAssetCategory;
      await expect(assets.update(building.id, { categoryId: atCost.id }, organizationId, ACTOR)).rejects.toMatchObject({ messageKey: 'fixed_assets.revalued_category_locked' });
    }));

  it('without a retained earnings account, a month that would realize a surplus is left out, and the close says why', () =>
    db.asTenant(organizationId, async () => {
      await setRetainedEarnings(null);
      const preview = await depreciation.preview(organizationId, '2026-10-31');
      expect(preview.skipped).toEqual([expect.objectContaining({ id: building.id, reason: 'missing_retained_earnings' })]);
      await setRetainedEarnings(account['retained']);
      expect((await depreciation.preview(organizationId, '2026-10-31')).skipped).toEqual([]);
    }));

  it('the reconciliation reads every revaluation on its day: cost, depreciation, impairment and surplus agree with the ledger to the cent', () =>
    db.asTenant(organizationId, async () => {
      await run('2026-10-31');
      const reconcile = (asOf: string) => capitalization.reconciliation(organizationId, asOf);
      for (const day of ['2025-12-31', '2026-01-15', '2026-01-31', '2026-04-10', '2026-05-20', '2026-07-31', '2026-09-15', '2026-10-31']) {
        const report = await reconcile(day);
        for (const row of report.accounts) {
          expect([day, row.code, Math.round(row.difference * 100), Math.round(row.untraced * 100), Math.round(row.unlinked * 100)]).toEqual([day, row.code, 0, 0, 0]);
        }
      }
      const october = await reconcile('2026-10-31');
      const surplus = october.accounts.find((row) => row.accountId === account['surplus']);
      const [{ held }] = await db.admin.query<Array<{ held: string }>>(
        `SELECT COALESCE(SUM("revaluation_surplus"), 0)::text AS held FROM "fixed_asset" WHERE "organization_id" = $1`,
        [organizationId],
      );
      expect(surplus).toMatchObject({ role: 'SURPLUS', register: Number(held), ledger: Number(held), difference: 0 });
      // A posting by hand on the surplus account is no asset's: listed, the difference explained.
      const general = (await db.uow.getRepository(Journal).findOneByOrFail({ organizationId, code: SYSTEM_JOURNALS.general.code })).id;
      await db.uow.transaction((manager) =>
        posting.createWithManager(
          manager,
          { date: '2026-10-31', description: 'QA a mano', journalId: general, lines: [{ accountId: account['bank'], debit: 100, credit: 0 }, { accountId: account['surplus'], debit: 0, credit: 100 }] } as never,
          organizationId,
          { actorUserId: ACTOR },
        ),
      );
      const after = (await reconcile('2026-10-31')).accounts.find((row) => row.accountId === account['surplus']);
      expect(after).toMatchObject({ difference: 100, untraced: 100, unlinked: 0 });
      expect((await capitalization.untracedPostings(organizationId, '2026-10-31', resolvePaging(1, 10))).rows).toEqual([expect.objectContaining({ accountId: account['surplus'], amount: 100 })]);
    }));

  it('the tax report carries the book side at its revalued amount on each period end', () =>
    db.asTenant(organizationId, async () => {
      const tower = await register(onUse, { name: 'QA-Torre', cost: 12_000, usefulLifeMonths: 120 });
      await db.uow.transaction((manager) =>
        taxBooks.open(manager, tower, { taxCategoryCode: null, method: 'STRAIGHT_LINE' as never, annualRate: 0.05, convention: 'FULL_MONTH', cost: 12_000, openingAccumulated: 0, openingThrough: null }),
      );
      await run('2025-12-31');
      await events.record(tower.id, revalue(13_500, '2026-01-20'), organizationId, ACTOR);
      await run('2026-02-28');
      const carryingOn = async (month: string) =>
        (await taxBooks.report(organizationId, month, month, resolvePaging(1, 50))).assets.rows.find((row) => row.assetId === tower.id)?.accountingCarrying;
      // Before: cost less a year of 100; after: the fair value less two months of 13 500 / 108.
      expect(await carryingOn('2025-12')).toBe(10_800);
      expect(await carryingOn('2026-02')).toBe(13_250);
    }));
});
