import { DataSource, EntityManager } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { FixedAssetsService } from './fixed-assets.service';
import { FixedAssetCapitalizationService } from './capitalization.service';
import { FixedAssetCategoriesService } from './fixed-asset-categories.service';
import { FixedAssetEventsService } from './fixed-asset-events.service';
import { FixedAssetsController } from './fixed-assets.controller';
import { mayHandleEvent } from './fixed-asset-event-permissions';
import { AuthenticatedUser } from '../security/principal';
import { TaxBookService } from './tax-book.service';
import { DepreciationService } from './depreciation.service';
import { AssetPostingService } from './asset-posting.service';
import { DepreciationRunTrigger } from './entities/fixed-asset-depreciation-run.entity';
import { DepreciationMethod, FixedAsset, FixedAssetCapitalization } from './entities/fixed-asset.entity';
import { FixedAssetBook } from './entities/fixed-asset-book.entity';
import { MeasurementModel, SurplusTransfer } from './entities/fixed-asset-category.entity';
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
import { createTestOrganization, describeWithDb, openTestDataSource } from '../common/database/testing/integration-db';
import { SYSTEM_JOURNALS } from '../contracts/ledger-posting/system-journals';
import { byLine, inLineOrder } from './testing/line-order';

/**
 * A part of an asset leaving, and an asset moving between branches (audit 2026-11-07, FINB-16), on
 * a real database and the real ledger: a quarter of a hundred chairs sold, its share of the cost,
 * the depreciation and the tax book with it, what stays depreciated as it was; a part of a revalued,
 * impaired truck by its cost, charged for its last days by the daily convention, its share of the
 * impairment and of the surplus with it; a declining balance's year after part of it left; the void;
 * the reconciliation and the tax report on any day; a transfer between branches, in order, voided;
 * and who may do which — a part leaving is a disposal, and takes its permission.
 */
describeWithDb('fixed-asset partial disposals and transfers', () => {
  jest.setTimeout(300_000);

  let dataSource: DataSource;
  let posting: AssetPostingService;
  let assets: FixedAssetsService;
  let categories: FixedAssetCategoriesService;
  let events: FixedAssetEventsService;
  let capitalization: FixedAssetCapitalizationService;
  let depreciation: DepreciationService;
  let taxBooks: TaxBookService;
  let organizationId: string;
  const account: Record<string, string> = {};
  const branch: Record<string, string> = {};
  const ACTOR = '11111111-1111-4111-8111-111111111111';
  const MANUAL = { trigger: DepreciationRunTrigger.MANUAL, ranByUserId: ACTOR } as const;

  /** The company's settings, read by their columns — without the organizations module's entity. */
  const settingsReader = {
    getForOrg: async (id: string, manager?: EntityManager) => {
      const [row] = await (manager ?? dataSource.manager).query(
        `SELECT "default_depreciation_expense_account_id" AS "defaultDepreciationExpenseAccountId",
                "default_accumulated_depreciation_account_id" AS "defaultAccumulatedDepreciationAccountId",
                "default_depreciation_convention" AS "defaultDepreciationConvention"
           FROM "organization_settings" WHERE "organization_id" = $1`,
        [id],
      );
      return row ?? null;
    },
  };

  beforeAll(async () => {
    dataSource = await openTestDataSource();
    organizationId = await createTestOrganization(dataSource, 'asset-parts');
    await dataSource.query(`UPDATE organizations SET country = 'DO', books_language = 'es' WHERE id = $1`, [organizationId]);
    const entries = new JournalEntriesService(
      dataSource.getRepository(JournalEntry),
      dataSource.getRepository(JournalEntryAttachment),
      dataSource,
      {} as never,
      {} as never,
      { startApprovalProcess: jest.fn().mockResolvedValue(null), announcePending: jest.fn() } as never,
      new EventEmitter2(),
      { enforceLimit: jest.fn().mockResolvedValue(undefined) } as never,
      new JournalEntryNumberingService(),
      { recordWithManager: jest.fn().mockResolvedValue(undefined) } as never,
      testExchangeRateResolver(dataSource),
    );
    posting = new AssetPostingService(entries);
    const lookup = new JournalLookupService(dataSource.getRepository(Journal));
    const i18n = new I18nService();
    const narrative = new LedgerNarrativeService(i18n);
    taxBooks = new TaxBookService(dataSource, i18n);
    depreciation = new DepreciationService(posting, new SchedulerLockService(dataSource), dataSource, settingsReader as never, lookup, taxBooks);
    capitalization = new FixedAssetCapitalizationService(dataSource, posting, lookup, narrative, testExchangeRateResolver(dataSource));
    assets = new FixedAssetsService(dataSource.getRepository(FixedAsset), dataSource, posting, lookup, depreciation, taxBooks, i18n, capitalization);
    categories = new FixedAssetCategoriesService(dataSource);
    events = new FixedAssetEventsService(dataSource, posting, lookup, depreciation, taxBooks, capitalization, narrative);

    await dataSource.getRepository(Ledger).save(
      dataSource.getRepository(Ledger).create({ organizationId, name: 'Libro principal', currency: 'DOP', isDefault: true, isActive: true }),
    );
    await dataSource.getRepository(Journal).save(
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
    await dataSource.getRepository(AccountingPeriod).save(periods);
    const make = async (key: string, code: string, type: AccountType, category: AccountCategory, nature: AccountNature) => {
      const saved = await dataSource.getRepository(Account).save(
        dataSource.getRepository(Account).create({ organizationId, code, name: { es: key }, type, category, nature, isPostable: true, isActive: true }),
      );
      account[key] = saved.id;
    };
    await make('bank', '1102', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT);
    await make('equipment', '1504', AccountType.ASSET, AccountCategory.NON_CURRENT_ASSET, AccountNature.DEBIT);
    await make('accumulated', '1591', AccountType.ASSET, AccountCategory.NON_CURRENT_ASSET, AccountNature.CREDIT);
    await make('impairment', '1593', AccountType.ASSET, AccountCategory.NON_CURRENT_ASSET, AccountNature.CREDIT);
    await make('surplus', '3250', AccountType.EQUITY, AccountCategory.OWNERS_EQUITY, AccountNature.CREDIT);
    await make('retained', '3300', AccountType.EQUITY, AccountCategory.RETAINED_EARNINGS, AccountNature.CREDIT);
    await make('gain', '4901', AccountType.REVENUE, AccountCategory.NON_OPERATING_REVENUE, AccountNature.CREDIT);
    await make('depreciation', '5201', AccountType.EXPENSE, AccountCategory.OPERATING_EXPENSE, AccountNature.DEBIT);
    await make('loss', '5901', AccountType.EXPENSE, AccountCategory.NON_OPERATING_EXPENSE, AccountNature.DEBIT);
    await make('impairmentLoss', '5902', AccountType.EXPENSE, AccountCategory.NON_OPERATING_EXPENSE, AccountNature.DEBIT);
    await dataSource.query(
      `INSERT INTO "organization_settings" ("organization_id", "base_currency", "default_depreciation_expense_account_id", "default_accumulated_depreciation_account_id", "default_retained_earnings_account_id")
       VALUES ($1, 'DOP', $2, $3, $4)`,
      [organizationId, account['depreciation'], account['accumulated'], account['retained']],
    );
    for (const [key, code] of [
      ['north', 'QA-N'],
      ['south', 'QA-S'],
    ] as const) {
      const [row] = await dataSource.query<Array<{ id: string }>>(
        `INSERT INTO "branches" ("organization_id", "code", "name") VALUES ($1, $2, $3) RETURNING "id"`,
        [organizationId, code, `QA-Sucursal ${key}`],
      );
      branch[key] = row.id;
    }
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    await dataSource.query(`DELETE FROM organizations WHERE id = $1`, [organizationId]);
    await dataSource.destroy();
  });

  const register = (dto: Partial<CreateFixedAssetDto> & Pick<CreateFixedAssetDto, 'name' | 'cost'>) =>
    assets.create(
      {
        acquisitionDate: '2025-01-01',
        usefulLifeMonths: 50,
        depreciationMethod: DepreciationMethod.STRAIGHT_LINE,
        depreciationConvention: 'FULL_MONTH',
        assetAccountId: account['equipment'],
        accumulatedDepreciationAccountId: account['accumulated'],
        impairmentAccountId: account['impairment'],
        capitalization: { method: FixedAssetCapitalization.POSTED, offsetAccountId: account['bank'] },
        ...dto,
      },
      organizationId,
      ACTOR,
    ) as Promise<FixedAsset>;
  const run = (through: string) => depreciation.runMonthlyDepreciation(organizationId, through, MANUAL);
  const reload = (id: string) => dataSource.getRepository(FixedAsset).findOneByOrFail({ id });
  const book = (assetId: string) => dataSource.getRepository(FixedAssetBook).findOneByOrFail({ fixedAssetId: assetId });
  // Debits first, largest first, then credits largest first — as numbers.
  const linesOf = async (entryId: string) =>
    (
      await dataSource.query<Array<{ account_id: string; debit: string; credit: string }>>(
        // By account code, so that two lines of one amount always come in the same order.
        `SELECT line."account_id", line."debit"::text AS debit, line."credit"::text AS credit
           FROM "journal_entry_lines" line JOIN "accounts" account ON account."id" = line."account_id"
          WHERE line."journal_entry_id" = $1 ORDER BY account."code"`,
        [entryId],
      )
    )
      .map((line): [string, number, number] => [line.account_id, Number(line.debit), Number(line.credit)])
      .sort(byLine);
  const chargeOf = async (assetId: string, periodEnd: string) => {
    const [row] = await dataSource.query<Array<{ amount: string }>>(
      `SELECT "amount"::text FROM "fixed_asset_depreciations" WHERE "fixed_asset_id" = $1 AND "period_end" = $2`,
      [assetId, periodEnd],
    );
    return row ? Number(row.amount) : null;
  };
  const taxChargeOf = async (assetId: string, periodEnd: string) => {
    const [row] = await dataSource.query<Array<{ amount: string }>>(
      `SELECT c."amount"::text FROM "fixed_asset_book_charges" c JOIN "fixed_asset_books" b ON b."id" = c."book_id"
        WHERE b."fixed_asset_id" = $1 AND c."period_end" = $2`,
      [assetId, periodEnd],
    );
    return row ? Number(row.amount) : null;
  };
  const part = (date: string, extra: Record<string, unknown>) => ({
    type: FixedAssetEventType.PARTIAL_DISPOSAL,
    date,
    reason: 'QA venta de una parte',
    cashAccountId: account['bank'],
    gainAccountId: account['gain'],
    lossAccountId: account['loss'],
    ...extra,
  });
  const reconciled = async (asOf: string) => {
    const report = await capitalization.reconciliation(organizationId, asOf);
    return report.accounts.map((row) => [asOf, row.code, Math.round(row.difference * 100), Math.round(row.untraced * 100), Math.round(row.unlinked * 100)]);
  };

  let chairs: FixedAsset;

  it('a quarter of the chairs sold: its share of the cost, the depreciation and the tax book leaves; what stays is depreciated as it was', async () => {
    chairs = await register({ name: 'QA-Sillas', cost: 10_000, quantity: 100 });
    await dataSource.transaction((manager) =>
      taxBooks.open(manager, chairs, { taxCategoryCode: null, method: 'STRAIGHT_LINE' as never, annualRate: 0.24, convention: 'FULL_MONTH', cost: 10_000, openingAccumulated: 0, openingThrough: null }),
    );
    await run('2025-12-31');
    expect(await reload(chairs.id)).toMatchObject({ accumulatedDepreciation: 2_400, quantity: 100 });

    // One measure only; units below what it groups.
    await expect(events.preview(chairs.id, part('2026-01-10', { units: 25, fraction: 0.25 }), organizationId)).rejects.toMatchObject({
      messageKey: 'fixed_assets.partial_disposal_measure_required',
    });
    await expect(events.preview(chairs.id, part('2026-01-10', { units: 100 }), organizationId)).rejects.toMatchObject({
      messageKey: 'fixed_assets.partial_disposal_units_invalid',
      params: { quantity: 100 },
    });
    const sale = part('2026-01-10', { units: 25, proceeds: 2_000 });
    expect(await events.preview(chairs.id, sale, organizationId)).toMatchObject({
      fraction: 0.25,
      quantityAfter: 75,
      amount: 2_500,
      depreciationCharged: 0,
      partCarrying: 1_900,
      resultChange: 100,
      costAfter: 7_500,
      accumulatedAfter: 1_800,
      carryingAfter: 5_700,
    });
    const sold = await events.record(chairs.id, sale, organizationId, ACTOR);
    expect(sold).toMatchObject({ type: 'PARTIAL_DISPOSAL', quantityBefore: 100, quantityAfter: 75, proceeds: 2_000, resultChange: 100, counterAccountId: account['gain'], taxBasisRemoved: 2_500, taxAccumulatedRemoved: 600 });
    expect(await linesOf(sold.journalEntryId as string)).toEqual(inLineOrder([
      [account['bank'], 2_000, 0],
      [account['accumulated'], 600, 0],
      [account['equipment'], 0, 2_500],
      [account['gain'], 0, 100],
    ]));
    expect(await reload(chairs.id)).toMatchObject({ cost: 7_500, accumulatedDepreciation: 1_800, quantity: 75, bookValue: 5_700 });
    expect(await book(chairs.id)).toMatchObject({ cost: 7_500, accumulatedDepreciation: 1_800 });

    // What stays: 5 700 over the 38 months left, 150 a month — and its tax book 24 % of 7 500.
    await run('2026-01-31');
    expect(await chargeOf(chairs.id, '2026-01-31')).toBe(150);
    expect(await taxChargeOf(chairs.id, '2026-01-31')).toBe(150);
  });

  it('a part leaving is voided while nothing was charged since: the asset, its units and its tax book as they were', async () => {
    const scrapped = await events.record(chairs.id, part('2026-02-05', { units: 15, proceeds: 0 }), organizationId, ACTOR);
    // 15 of 75: 1 500 of cost and 390 of depreciation; nothing for it, a loss of 1 110.
    expect(scrapped).toMatchObject({ amount: 1_500, resultChange: -1_110, counterAccountId: account['loss'], cashAccountId: null });
    expect(await reload(chairs.id)).toMatchObject({ cost: 6_000, quantity: 60 });
    await events.void(chairs.id, scrapped.id, 'QA eran otras sillas', organizationId, ACTOR);
    expect(await reload(chairs.id)).toMatchObject({ cost: 7_500, accumulatedDepreciation: 1_950, quantity: 75, bookValue: 5_550 });
    expect(await book(chairs.id)).toMatchObject({ cost: 7_500, accumulatedDepreciation: 1_950 });
  });

  it('a part of a revalued, impaired truck by its cost: charged for its last days, its share of the impairment and of the surplus with it', async () => {
    const trucks = await categories.create(
      {
        code: 'QA-CAM',
        name: 'QA-Camiones',
        measurementModel: MeasurementModel.REVALUATION,
        revaluationSurplusAccountId: account['surplus'],
        surplusTransfer: SurplusTransfer.ON_DISPOSAL,
      },
      organizationId,
    );
    const truck = await register({ name: 'QA-Camión', cost: 60_000, usefulLifeMonths: 60, depreciationConvention: 'DAILY', categoryId: trucks.id });
    await run('2025-12-31');
    await events.record(truck.id, { type: FixedAssetEventType.REVALUATION, date: '2026-01-15', reason: 'QA tasación', fairValue: 54_000 }, organizationId, ACTOR);
    await run('2026-03-31');
    // 54 000 over 48 months: 1 125 a month. A loss of 5 625 the surplus of 6 000 takes whole.
    await events.record(truck.id, { type: FixedAssetEventType.IMPAIRMENT, date: '2026-04-08', reason: 'QA choque', recoverableAmount: 45_000 }, organizationId, ACTOR);
    await run('2026-04-30');
    expect(await reload(truck.id)).toMatchObject({ cost: 54_000, accumulatedDepreciation: 4_375, accumulatedImpairment: 5_625, revaluationSurplus: 375 });

    // A quarter of it by its cost, on the 16th of May: its 250 a month for sixteen of thirty-one days.
    const sale = part('2026-05-16', { costPortion: 13_500, proceeds: 11_000 });
    const preview = await events.preview(truck.id, sale, organizationId);
    expect(preview).toMatchObject({ fraction: 0.25, depreciationCharged: 129.03, partCarrying: 10_870.97, resultChange: 129.03, surplusChange: -93.75 });
    const sold = await events.record(truck.id, sale, organizationId, ACTOR);
    expect(await linesOf(sold.journalEntryId as string)).toEqual(inLineOrder([
      [account['bank'], 11_000, 0],
      [account['impairment'], 1_406.25, 0],
      [account['accumulated'], 1_222.78, 0],
      [account['depreciation'], 129.03, 0],
      [account['surplus'], 93.75, 0],
      [account['equipment'], 0, 13_500],
      [account['accumulated'], 0, 129.03],
      [account['gain'], 0, 129.03],
      [account['retained'], 0, 93.75],
    ]));
    expect(await reload(truck.id)).toMatchObject({ cost: 40_500, accumulatedDepreciation: 3_281.25, accumulatedImpairment: 4_218.75, revaluationSurplus: 281.25, bookValue: 33_000 });

    // What stays is charged its whole May: 33 000 over the 44 months left.
    await run('2026-05-31');
    expect(await chargeOf(truck.id, '2026-05-31')).toBe(750);
    for (const day of ['2026-05-15', '2026-05-16', '2026-05-31']) {
      for (const row of await reconciled(day)) expect(row).toEqual([day, row[1], 0, 0, 0]);
    }
  });

  it("a declining balance's year after part of it left runs on the share that stayed", async () => {
    const oven = await register({ name: 'QA-Horno', cost: 40_000, usefulLifeMonths: 120, depreciationMethod: DepreciationMethod.DECLINING_BALANCE, decliningAnnualRate: 0.25 });
    await run('2026-03-31');
    expect(await reload(oven.id)).toMatchObject({ accumulatedDepreciation: 11_875 });
    // Half of it scrapped: nothing for it, the loss its carrying amount.
    const half = await events.record(oven.id, part('2026-04-05', { fraction: 0.5, proceeds: 0 }), organizationId, ACTOR);
    expect(half).toMatchObject({ amount: 20_000, resultChange: -14_062.5 });
    await run('2026-04-30');
    // A quarter a year of the half of 30 000 the year started on: 312.50 a month — not of 15 937.50.
    expect(await chargeOf(oven.id, '2026-04-30')).toBe(312.5);
  });

  it('the tax report reads a part leaving on its day: opening + deduction − retired = closing', async () => {
    const january = await taxBooks.report(organizationId, '2026-01', '2026-01', resolvePaging(1, 50));
    const row = january.assets.rows.find((line) => line.assetId === chairs.id);
    expect(row).toMatchObject({ basis: 7_500, openingAccumulated: 2_400, deduction: 150, retired: 600, closingAccumulated: 1_950, taxValue: 5_550 });
    const december = (await taxBooks.report(organizationId, '2025-12', '2025-12', resolvePaging(1, 50))).assets.rows.find((line) => line.assetId === chairs.id);
    // Before the part left: the whole basis.
    expect(december).toMatchObject({ basis: 10_000, closingAccumulated: 2_400, retired: 0, accountingCarrying: 7_600 });
  });

  it('an asset moves between branches by a transfer, in order, that posts nothing and is voided back', async () => {
    const forklift = await register({ name: 'QA-Montacargas', cost: 12_000, branchId: branch['north'] });
    await run('2026-02-28');
    // Once in the books, its branch changes by a transfer, not an edit.
    await expect(assets.update(forklift.id, { branchId: branch['south'] }, organizationId, ACTOR)).rejects.toMatchObject({ messageKey: 'fixed_assets.branch_changes_by_transfer' });
    const move = { type: FixedAssetEventType.TRANSFER, date: '2026-02-15', reason: 'QA traslado al sur', toBranchId: branch['south'] };
    await expect(events.record(forklift.id, { ...move, toBranchId: branch['north'] }, organizationId, ACTOR)).rejects.toMatchObject({ messageKey: 'fixed_assets.transfer_same_branch' });
    // A month already charged does not stop it: it values nothing.
    const moved = await events.record(forklift.id, move, organizationId, ACTOR);
    expect(moved).toMatchObject({ type: 'TRANSFER', fromBranchId: branch['north'], toBranchId: branch['south'], journalEntryId: null, amount: 0 });
    expect(await reload(forklift.id)).toMatchObject({ branchId: branch['south'] });
    await expect(events.record(forklift.id, { ...move, date: '2026-02-10', toBranchId: null }, organizationId, ACTOR)).rejects.toMatchObject({
      messageKey: 'fixed_assets.transfer_before_latest_event',
      params: { date: '2026-02-15' },
    });
    await events.void(forklift.id, moved.id, 'QA no salió', organizationId, ACTOR);
    expect(await reload(forklift.id)).toMatchObject({ branchId: branch['north'] });
  });

  it('the register on a day: what was held then, what it stood at, and — by its transfers — where', async () => {
    const cart = await register({ name: 'QA-Carretilla', cost: 1_000, branchId: branch['north'] });
    const ladder = await register({ name: 'QA-Escalera', cost: 1_000, branchId: branch['north'] });
    const move = (date: string, toBranchId: string | null) =>
      events.record(cart.id, { type: FixedAssetEventType.TRANSFER, date, reason: 'QA traslado', toBranchId }, organizationId, ACTOR);
    await move('2026-02-10', branch['south']);
    // Out of every branch — to a customer's site, say —, then voided and moved again the same day.
    const out = await move('2026-03-05', null);
    await events.void(cart.id, out.id, 'QA no salió', organizationId, ACTOR);
    await move('2026-03-05', null);
    await assets.dispose(
      ladder.id,
      { disposalDate: '2026-03-20', salePrice: 0, disposalReason: 'QA rota', lossOnDisposalAccountId: account['loss'] },
      organizationId,
      ACTOR,
    );
    const held = async (asOf: string, branchId?: string) => {
      const page = await assets.findAll(organizationId, { asOf, branchId, pageSize: 100 });
      return page.rows.filter((row) => row.id === cart.id || row.id === ladder.id).map((row) => [row.name, row.onDay?.branchId ?? null]);
    };
    // Before it was bought it was nowhere; before its first transfer, where that one took it from.
    expect(await held('2024-12-31')).toEqual([]);
    expect(await held('2026-01-31', branch['north'])).toEqual(expect.arrayContaining([['QA-Carretilla', branch['north']], ['QA-Escalera', branch['north']]]));
    expect(await held('2026-01-31', branch['south'])).toEqual([]);
    // After it, where it went; the voided transfer moved nothing.
    expect(await held('2026-02-20', branch['south'])).toEqual([['QA-Carretilla', branch['south']]]);
    expect(await held('2026-02-20', branch['north'])).toEqual([['QA-Escalera', branch['north']]]);
    // Out of every branch from the 5th of March; the ladder, gone from the 20th.
    expect(await held('2026-03-10')).toEqual(expect.arrayContaining([['QA-Carretilla', null], ['QA-Escalera', branch['north']]]));
    expect(await held('2026-03-10', branch['south'])).toEqual([]);
    expect(await held('2026-03-25')).toEqual([['QA-Carretilla', null]]);
    // Without a day, the branch it is at now.
    const now = await assets.findAll(organizationId, { branchId: branch['north'], pageSize: 100 });
    expect(now.rows.map((row) => row.id)).not.toContain(cart.id);
  });

  it('what each asset stood at on a day — before a part left, before a revaluation —, and on a day after everything, what it stands at now', async () => {
    const onDay = async (asOf: string, name: string) => {
      const page = await assets.findAll(organizationId, { asOf, search: name, pageSize: 100 });
      return page.rows.find((row) => row.name === name)?.onDay;
    };
    // The chairs, before the quarter left in January: 10 000 less the twelve months of 2025.
    expect(await onDay('2025-12-31', 'QA-Sillas')).toMatchObject({ cost: 10_000, accumulatedDepreciation: 2_400, accumulatedImpairment: 0, bookValue: 7_600 });
    // The day it left — its share gone, January not yet charged; then January's 150.
    expect(await onDay('2026-01-15', 'QA-Sillas')).toMatchObject({ cost: 7_500, accumulatedDepreciation: 1_800, bookValue: 5_700 });
    expect(await onDay('2026-01-31', 'QA-Sillas')).toMatchObject({ cost: 7_500, accumulatedDepreciation: 1_950, bookValue: 5_550 });
    // On a day after everything, each asset of the register stands where it stands now.
    const today = '2030-12-31';
    const page = await assets.findAll(organizationId, { asOf: today, pageSize: 200 });
    expect(page.rows.length).toBeGreaterThan(3);
    for (const row of page.rows) {
      expect([row.name, row.onDay?.cost, row.onDay?.accumulatedDepreciation, row.onDay?.accumulatedImpairment, row.onDay?.branchId ?? null]).toEqual([
        row.name,
        Number(row.cost),
        Number(row.accumulatedDepreciation),
        Number(row.accumulatedImpairment ?? 0),
        row.branchId ?? null,
      ]);
    }
  });

  it('a part leaving takes the disposal permission to be previewed, recorded and voided; a transfer, keeping the register', async () => {
    const controller = new FixedAssetsController(assets, depreciation, categories, taxBooks, capitalization, events);
    const keeper = { id: ACTOR, organizationId, permissions: ['fixed_assets:view', 'fixed_assets:manage'] } as unknown as AuthenticatedUser;
    const disposer = { ...keeper, permissions: [...keeper.permissions, 'fixed_assets:dispose'] } as unknown as AuthenticatedUser;
    const forklift = await dataSource.getRepository(FixedAsset).findOneByOrFail({ organizationId, name: 'QA-Montacargas' });
    const tenth = part('2026-03-10', { fraction: 0.1, proceeds: 0 }) as never;
    const denied = { messageKey: 'auth.you_do_not_have_permission_perform' };
    // Refused before anything is worked out — the route's guard let the keeper in; the event does not.
    await expect(Promise.resolve().then(() => controller.previewEvent(forklift.id, tenth, keeper))).rejects.toMatchObject(denied);
    await expect(Promise.resolve().then(() => controller.recordEvent(forklift.id, tenth, keeper))).rejects.toMatchObject(denied);
    expect(await reload(forklift.id)).toMatchObject({ cost: 12_000 });
    const left = await controller.recordEvent(forklift.id, tenth, disposer);
    expect(await reload(forklift.id)).toMatchObject({ cost: 10_800 });
    // Voiding it takes it back into the books: the same permission.
    await expect(controller.voidEvent(forklift.id, left.id, { reason: 'QA no salió' } as never, keeper)).rejects.toMatchObject(denied);
    await controller.voidEvent(forklift.id, left.id, { reason: 'QA no salió' } as never, disposer);
    // A transfer is the register's own: keeping it is enough.
    const moved = await controller.recordEvent(forklift.id, { type: FixedAssetEventType.TRANSFER, date: '2026-03-12', reason: 'QA traslado', toBranchId: branch['south'] } as never, keeper);
    await controller.voidEvent(forklift.id, moved.id, { reason: 'QA no salió' } as never, keeper);
    expect(await reload(forklift.id)).toMatchObject({ cost: 12_000, branchId: branch['north'] });
    // An unknown event is not found — not allowed, not refused.
    await expect(controller.voidEvent(forklift.id, '00000000-0000-4000-8000-000000000000', { reason: 'QA' } as never, disposer)).rejects.toMatchObject({ messageKey: 'fixed_assets.event_not_found' });
    // A wildcard covers the disposal, as the guard reads it; the other events need nothing more.
    expect(mayHandleEvent(FixedAssetEventType.PARTIAL_DISPOSAL, ['fixed_assets:*'])).toBe(true);
    expect(mayHandleEvent(FixedAssetEventType.PARTIAL_DISPOSAL, ['*'])).toBe(true);
    expect(mayHandleEvent(FixedAssetEventType.PARTIAL_DISPOSAL, ['fixed_assets:manage'])).toBe(false);
    expect(mayHandleEvent(FixedAssetEventType.PARTIAL_DISPOSAL, null)).toBe(false);
    for (const type of [FixedAssetEventType.ADDITION, FixedAssetEventType.IMPAIRMENT, FixedAssetEventType.IMPAIRMENT_REVERSAL, FixedAssetEventType.REVALUATION, FixedAssetEventType.TRANSFER]) {
      expect(mayHandleEvent(type, ['fixed_assets:manage'])).toBe(true);
    }
  });
});
