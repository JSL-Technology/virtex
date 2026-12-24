import { DataSource, EntityManager } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { FixedAssetsService } from './fixed-assets.service';
import { FixedAssetCapitalizationService } from './capitalization.service';
import { FixedAssetEventsService } from './fixed-asset-events.service';
import { TaxBookService } from './tax-book.service';
import { DepreciationService } from './depreciation.service';
import { AssetPostingService } from './asset-posting.service';
import { DepreciationRunTrigger } from './entities/fixed-asset-depreciation-run.entity';
import { DepreciationMethod, FixedAsset, FixedAssetCapitalization } from './entities/fixed-asset.entity';
import { FixedAssetEventCapitalization, FixedAssetEventType } from './entities/fixed-asset-event.entity';
import { FixedAssetBook } from './entities/fixed-asset-book.entity';
import { CreateFixedAssetDto } from './dto/fixed-asset.dto';
import { describeEntryOrigin } from '../journal-entries/entry-origin';
import { I18nService } from '../i18n/i18n.service';
import { LedgerNarrativeService } from '../journal-entries/ledger-narrative.service';
import { JournalLookupService } from '../journal-entries/services/journal-lookup.service';
import { Journal } from '../journal-entries/entities/journal.entity';
import { JournalEntry } from '../journal-entries/entities/journal-entry.entity';
import { JournalEntryAttachment } from '../journal-entries/entities/journal-entry-attachment.entity';
import { JournalEntriesService } from '../journal-entries/journal-entries.service';
import { JournalEntryNumberingService } from '../journal-entries/journal-entry-numbering.service';
import { CreateJournalEntryDto } from '../journal-entries/dto/create-journal-entry.dto';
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
 * What happens to an asset's value after it is registered (audit 2026-11-07, FINB-16), on a real
 * database and the real ledger: a later cost added — posted here, or from an entry already in the
 * books, never for more than it debited —, an impairment down to the recoverable amount (IAS 36.59)
 * and its reversal, capped at what the asset would carry had it never been impaired (IAS 36.117);
 * the depreciation after each, on what is left over the life that remains; the void of the latest;
 * the disposal taking the impairment out; the tax basis; and the reconciliation, day by day.
 */
describeWithDb('fixed-asset events: additions, impairments and their reversals', () => {
  jest.setTimeout(240_000);

  let dataSource: DataSource;
  let entries: JournalEntriesService;
  let posting: AssetPostingService;
  let assets: FixedAssetsService;
  let events: FixedAssetEventsService;
  let capitalization: FixedAssetCapitalizationService;
  let depreciation: DepreciationService;
  let taxBooks: TaxBookService;
  let organizationId: string;
  let generalJournalId: string;
  const account: Record<string, string> = {};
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
    organizationId = await createTestOrganization(dataSource, 'asset-events');
    await dataSource.query(`UPDATE organizations SET country = 'DO', books_language = 'es' WHERE id = $1`, [organizationId]);
    entries = new JournalEntriesService(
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
    events = new FixedAssetEventsService(dataSource, posting, lookup, depreciation, taxBooks, capitalization, narrative);

    await dataSource.getRepository(Ledger).save(
      dataSource.getRepository(Ledger).create({ organizationId, name: 'Libro principal', currency: 'DOP', isDefault: true, isActive: true }),
    );
    const journals = await dataSource.getRepository(Journal).save(
      Object.values(SYSTEM_JOURNALS).map((journal) => ({ organizationId, code: journal.code, name: journal.code, type: journal.type })),
    );
    generalJournalId = journals.find((journal) => journal.code === SYSTEM_JOURNALS.general.code)?.id as string;
    const periods = [];
    for (let index = 0; index < 24; index++) {
      const start = new Date(Date.UTC(2025, 6 + index, 1));
      const end = new Date(Date.UTC(2025, 7 + index, 0));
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
    await make('payable', '2101', AccountType.LIABILITY, AccountCategory.CURRENT_LIABILITY, AccountNature.CREDIT);
    await make('reversalIncome', '4902', AccountType.REVENUE, AccountCategory.NON_OPERATING_REVENUE, AccountNature.CREDIT);
    await make('depreciation', '5201', AccountType.EXPENSE, AccountCategory.OPERATING_EXPENSE, AccountNature.DEBIT);
    await make('disposalLoss', '5901', AccountType.EXPENSE, AccountCategory.NON_OPERATING_EXPENSE, AccountNature.DEBIT);
    await make('impairmentLoss', '5902', AccountType.EXPENSE, AccountCategory.NON_OPERATING_EXPENSE, AccountNature.DEBIT);
    await dataSource.query(
      `INSERT INTO "organization_settings" ("organization_id", "base_currency", "default_depreciation_expense_account_id", "default_accumulated_depreciation_account_id")
       VALUES ($1, 'DOP', $2, $3)`,
      [organizationId, account['depreciation'], account['accumulated']],
    );
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    await dataSource.query(`DELETE FROM organizations WHERE id = $1`, [organizationId]);
    await dataSource.destroy();
  });

  const register = (dto: Partial<CreateFixedAssetDto> & Pick<CreateFixedAssetDto, 'name' | 'cost'>) =>
    assets.create(
      {
        acquisitionDate: '2026-01-01',
        usefulLifeMonths: 24,
        depreciationMethod: DepreciationMethod.STRAIGHT_LINE,
        depreciationConvention: 'FULL_MONTH',
        assetAccountId: account['equipment'],
        accumulatedDepreciationAccountId: account['accumulated'],
        capitalization: { method: FixedAssetCapitalization.POSTED, offsetAccountId: account['bank'] },
        ...dto,
      },
      organizationId,
      ACTOR,
    );
  const run = (through: string) => depreciation.runMonthlyDepreciation(organizationId, through, MANUAL);
  const reload = (id: string) => dataSource.getRepository(FixedAsset).findOneByOrFail({ id });
  const linesOf = async (entryId: string) =>
    (
      await dataSource.query<Array<{ account_id: string; debit: string; credit: string }>>(
        `SELECT l."account_id", l."debit"::text, l."credit"::text FROM "journal_entry_lines" l JOIN "accounts" a ON a."id" = l."account_id" WHERE l."journal_entry_id" = $1 ORDER BY l."debit" DESC, l."credit" DESC, a."code"`,
        [entryId],
      )
    )
      .map((line): [string, number, number] => [
        line.account_id,
        Number(line.debit),
        Number(line.credit),
      ])
      .sort(byLine);
  const isReversed = async (entryId: string) => (await dataSource.getRepository(JournalEntry).findOneByOrFail({ id: entryId })).isReversed;
  const chargeOf = async (assetId: string, periodEnd: string) => {
    const [row] = await dataSource.query<Array<{ amount: string }>>(
      `SELECT "amount"::text FROM "fixed_asset_depreciations" WHERE "fixed_asset_id" = $1 AND "period_end" = $2`,
      [assetId, periodEnd],
    );
    return row ? Number(row.amount) : null;
  };
  const manual = (date: string, lines: Array<[key: string, debit: number, credit: number]>) =>
    dataSource.transaction((manager) =>
      posting.createWithManager(
        manager,
        {
          date,
          description: 'QA asiento manual',
          journalId: generalJournalId,
          lines: lines.map(([key, debit, credit]) => ({ accountId: account[key], debit, credit })),
        } as CreateJournalEntryDto,
        organizationId,
        { actorUserId: ACTOR },
      ),
    );
  const posted = (offset = 'bank') => ({ method: FixedAssetEventCapitalization.POSTED, offsetAccountId: account[offset] });

  let truck: FixedAsset;
  let press: FixedAsset;

  it('an addition posted here: its cost in, depreciated from the next month over what is left — voided while nothing was charged since', async () => {
    truck = (await register({ name: 'QA-Camión', cost: 12_000 })) as FixedAsset;
    await run('2026-06-30');
    const addition = { type: FixedAssetEventType.ADDITION, date: '2026-07-10', reason: 'QA motor nuevo', amount: 3_000, capitalization: posted() };

    // What the form shows before it is saved is what saving it records.
    expect(await events.preview(truck.id, addition, organizationId)).toMatchObject({ carryingBefore: 9_000, amount: 3_000, carryingAfter: 12_000, costAfter: 15_000, lifeAfter: 24 });
    const first = await events.record(truck.id, addition, organizationId, ACTOR);
    expect(first).toMatchObject({ type: 'ADDITION', amount: 3_000, costBefore: 12_000, accumulatedBefore: 3_000, carryingAfter: 12_000, voidable: true });
    expect(first.journalEntryNumber).toEqual(expect.any(String));
    const entry = await dataSource.getRepository(JournalEntry).findOneByOrFail({ id: first.journalEntryId as string });
    expect(describeEntryOrigin(entry)).toMatchObject({ locked: true, reason: 'fixed-asset-event', document: { route: `/accounting/fixed-assets/${truck.id}` } });
    expect(await linesOf(entry.id)).toEqual(inLineOrder([
      [account['equipment'], 3_000, 0],
      [account['bank'], 0, 3_000],
    ]));
    expect(await reload(truck.id)).toMatchObject({ cost: 15_000, bookValue: 12_000 });

    // A month already charged, or months still due before it: the event cannot be measured there.
    await expect(events.record(truck.id, { ...addition, date: '2026-06-15' }, organizationId, ACTOR)).rejects.toMatchObject({ messageKey: 'fixed_assets.event_month_charged' });
    await expect(events.record(truck.id, { ...addition, date: '2026-09-10' }, organizationId, ACTOR)).rejects.toMatchObject({
      messageKey: 'fixed_assets.event_depreciation_due',
      params: { through: '2026-08-31' },
    });

    // Voided while nothing was charged since: the entry reversed, the asset as it was.
    const voided = await events.void(truck.id, first.id, 'QA cargado por error', organizationId, ACTOR);
    expect(voided).toMatchObject({ voidReason: 'QA cargado por error', voidable: false });
    expect(voided.voidJournalEntryNumber).toEqual(expect.any(String));
    expect(await isReversed(first.journalEntryId as string)).toBe(true);
    expect(await reload(truck.id)).toMatchObject({ cost: 12_000, bookValue: 9_000 });
    await expect(events.void(truck.id, first.id, 'otra vez', organizationId, ACTOR)).rejects.toMatchObject({ messageKey: 'fixed_assets.event_already_voided' });

    // Recorded again, and charged: 12 000 left over the 18 months left is 666.67 a month.
    const second = await events.record(truck.id, { ...addition, date: '2026-07-20' }, organizationId, ACTOR);
    await run('2026-07-31');
    expect(await chargeOf(truck.id, '2026-07-31')).toBe(666.67);
    // The month after it was charged with it: it can no longer be voided.
    await expect(events.void(truck.id, second.id, 'tarde', organizationId, ACTOR)).rejects.toMatchObject({ messageKey: 'fixed_assets.event_void_after_depreciation' });
  });

  it('an addition from an entry already in the books: never for more than it debited, and the entry is not reversed from under it', async () => {
    const invoice = await manual('2026-08-02', [
      ['equipment', 5_000, 0],
      ['payable', 0, 5_000],
    ]);
    const fromEntry = { type: FixedAssetEventType.ADDITION, reason: 'QA caja nueva', capitalization: { method: FixedAssetEventCapitalization.JOURNAL_ENTRY, journalEntryId: invoice.id } };
    const added = await events.record(truck.id, { ...fromEntry, date: '2026-08-05', amount: 5_000 }, organizationId, ACTOR);
    expect(added).toMatchObject({ capitalizationMethod: 'JOURNAL_ENTRY', sourceEntryId: invoice.id, journalEntryId: null });
    await expect(events.record(truck.id, { ...fromEntry, date: '2026-08-06', amount: 1 }, organizationId, ACTOR)).rejects.toMatchObject({
      messageKey: 'fixed_assets.capitalization_exceeds_source',
      params: { available: 0 },
    });
    await expect(entries.reverse(invoice.id, organizationId, { reversalDate: '2026-08-31', reason: 'QA' } as never, { actorUserId: ACTOR })).rejects.toMatchObject({
      messageKey: 'journal_entries.entry_capitalized_fixed_assets',
    });
    expect((await capitalization.sources(organizationId, resolvePaging(1, 100))).rows.map((row) => row.journalEntryId)).not.toContain(invoice.id);
    // The asset's own capitalization still covers its own cost, not what was added to it.
    expect(await capitalization.ownCost(dataSource.manager, await reload(truck.id))).toBe(12_000);
  });

  it('an impairment writes the carrying amount down to the recoverable amount; the depreciation after it is charged on what is left', async () => {
    press = (await register({ name: 'QA-Prensa', cost: 24_000, impairmentAccountId: account['impairment'] })) as FixedAsset;
    await run('2026-04-30');
    const impairment = { type: FixedAssetEventType.IMPAIRMENT, reason: 'QA caída del mercado', counterAccountId: account['impairmentLoss'] };
    await expect(events.record(press.id, { ...impairment, date: '2026-06-10', recoverableAmount: 15_000 }, organizationId, ACTOR)).rejects.toMatchObject({
      messageKey: 'fixed_assets.event_depreciation_due',
    });
    await expect(events.record(press.id, { ...impairment, date: '2026-05-15', recoverableAmount: 25_000 }, organizationId, ACTOR)).rejects.toMatchObject({
      messageKey: 'fixed_assets.impairment_not_below_carrying',
      params: { carrying: 20_000 },
    });
    await expect(events.record(press.id, { ...impairment, date: '2026-05-15', recoverableAmount: 15_000, counterAccountId: account['impairment'] }, organizationId, ACTOR)).rejects.toMatchObject({
      messageKey: 'fixed_assets.event_counter_is_register_account',
    });
    const written = await events.record(press.id, { ...impairment, date: '2026-05-15', recoverableAmount: 15_000 }, organizationId, ACTOR);
    expect(written).toMatchObject({ type: 'IMPAIRMENT', amount: 5_000, recoverableAmount: 15_000, accountId: account['impairment'], carryingAfter: 15_000 });
    expect(await linesOf(written.journalEntryId as string)).toEqual(inLineOrder([
      [account['impairmentLoss'], 5_000, 0],
      [account['impairment'], 0, 5_000],
    ]));
    expect(await reload(press.id)).toMatchObject({ accumulatedImpairment: 5_000, bookValue: 15_000 });
    await run('2026-05-31');
    // 24 000 − 4 000 − 5 000 over the twenty months left.
    expect(await chargeOf(press.id, '2026-05-31')).toBe(750);

    // Below the residual value, the residual is revised with it — or it is refused, saying so.
    const lathe = (await register({ name: 'QA-Torno', cost: 10_000, residualValue: 2_000, usefulLifeMonths: 10, acquisitionDate: '2026-11-01' })) as FixedAsset;
    const below = { ...impairment, date: '2026-11-10', recoverableAmount: 1_000 };
    await expect(events.record(lathe.id, below, organizationId, ACTOR)).rejects.toMatchObject({ messageKey: 'fixed_assets.impairment_below_residual', params: { residual: 2_000 } });
    const revised = await events.record(lathe.id, { ...below, residualValue: 500 }, organizationId, ACTOR);
    expect(revised).toMatchObject({ amount: 9_000, residualBefore: 2_000, residualAfter: 500, carryingAfter: 1_000 });
    // The latest event, nothing charged after it: voided, the residual back as it was.
    await events.void(lathe.id, revised.id, 'QA medición repetida', organizationId, ACTOR);
    expect(await reload(lathe.id)).toMatchObject({ accumulatedImpairment: 0, residualValue: 2_000, bookValue: 10_000 });
    expect(await isReversed(revised.journalEntryId as string)).toBe(true);
  });

  it('a reversal writes back no more than was impaired, nor above what the asset would carry had it never been', async () => {
    await run('2026-08-31');
    // 4 000 by April, 750 a month since: 7 000; carrying 24 000 − 7 000 − 5 000 = 12 000. Never
    // impaired it would carry 24 000 − 8 × 1 000 = 16 000.
    const reversal = { type: FixedAssetEventType.IMPAIRMENT_REVERSAL, date: '2026-09-10', reason: 'QA el mercado se recuperó', recoverableAmount: 20_000, counterAccountId: account['reversalIncome'] };
    expect(await events.preview(press.id, reversal, organizationId)).toMatchObject({
      carryingBefore: 12_000,
      amount: 4_000,
      carryingAfter: 16_000,
      carryingWithoutImpairment: 16_000,
      reversalCap: 4_000,
      impairmentAfter: 1_000,
    });
    const back = await events.record(press.id, reversal, organizationId, ACTOR);
    expect(await linesOf(back.journalEntryId as string)).toEqual(inLineOrder([
      [account['impairment'], 4_000, 0],
      [account['reversalIncome'], 0, 4_000],
    ]));
    await expect(events.record(press.id, { ...reversal, date: '2026-09-12' }, organizationId, ACTOR)).rejects.toMatchObject({ messageKey: 'fixed_assets.reversal_capped' });
    await run('2026-09-30');
    // On schedule again: what it would have charged had it never been impaired.
    expect(await chargeOf(press.id, '2026-09-30')).toBe(1_000);
    // Charged since, it is not voided; and the impairment before it is not the latest.
    await expect(events.void(press.id, back.id, 'tarde', organizationId, ACTOR)).rejects.toMatchObject({ messageKey: 'fixed_assets.event_void_after_depreciation' });
    const [impairmentEvent] = (await events.list(press.id, organizationId)).filter((event) => event.type === 'IMPAIRMENT');
    await expect(events.void(press.id, impairmentEvent.id, 'tarde', organizationId, ACTOR)).rejects.toMatchObject({ messageKey: 'fixed_assets.event_not_latest' });
  });

  it('the reconciliation reads each event on its own day, and explains the difference to the cent', async () => {
    const reconcile = async (asOf: string) => capitalization.reconciliation(organizationId, asOf);
    const rowOf = (report: Awaited<ReturnType<typeof reconcile>>, key: string) => report.accounts.find((row) => row.accountId === account[key]);
    const explained = (report: Awaited<ReturnType<typeof reconcile>>) => {
      for (const row of report.accounts) expect([row.code, Math.round(row.difference * 100)]).toEqual([row.code, Math.round((row.untraced - row.unlinked) * 100)]);
    };
    // The impairment account on its own row, in the sense it keeps.
    const june = await reconcile('2026-06-30');
    expect(rowOf(june, 'impairment')).toMatchObject({ role: 'IMPAIRMENT', register: 5_000, ledger: 5_000, difference: 0 });
    // The voided addition and its void cancel; the second addition counts from its day.
    expect(rowOf(await reconcile('2026-07-15'), 'equipment')).toMatchObject({ register: 12_000 + 24_000, difference: 0, untraced: 0 });
    expect(rowOf(await reconcile('2026-07-31'), 'equipment')).toMatchObject({ register: 15_000 + 24_000, difference: 0 });
    for (const day of ['2026-05-15', '2026-07-15', '2026-08-04', '2026-08-05', '2026-09-30', '2026-12-31']) explained(await reconcile(day));
    const december = await reconcile('2026-12-31');
    expect(rowOf(december, 'impairment')).toMatchObject({ register: 1_000, ledger: 1_000, difference: 0 });
    expect(rowOf(december, 'equipment')).toMatchObject({ difference: 0, untraced: 0, unlinked: 0 });
  });

  it('a disposal takes the impairment out with the asset, and leaves no event to record after it', async () => {
    const sold = await assets.dispose(
      press.id,
      { disposalDate: '2026-10-20', salePrice: 10_000, disposalReason: 'QA venta', cashAccountId: account['bank'], lossOnDisposalAccountId: account['disposalLoss'] },
      organizationId,
      ACTOR,
    );
    // Carrying 24 000 − 8 000 − 1 000 = 15 000; sold for 10 000.
    expect(await linesOf(sold.disposalJournalEntryId as string)).toEqual(
      expect.arrayContaining([
        [account['bank'], 10_000, 0],
        [account['accumulated'], 8_000, 0],
        [account['impairment'], 1_000, 0],
        [account['disposalLoss'], 5_000, 0],
        [account['equipment'], 0, 24_000],
      ]),
    );
    await expect(
      events.record(press.id, { type: FixedAssetEventType.ADDITION, date: '2026-10-25', reason: 'QA', amount: 100, capitalization: posted() }, organizationId, ACTOR),
    ).rejects.toMatchObject({ messageKey: 'fixed_assets.event_asset_retired' });
    // The impairment account nets to zero in the ledger, and nothing stands on it: nothing to say.
    const report = await capitalization.reconciliation(organizationId, '2026-12-31');
    expect(report.accounts.find((row) => row.accountId === account['impairment'])).toBeUndefined();
    expect(report.accounts.find((row) => row.accountId === account['equipment'])).toMatchObject({ difference: 0, untraced: 0, unlinked: 0 });
  });

  it('an addition adds to the tax basis unless told not to, and its void takes it back out', async () => {
    const van = (await register({ name: 'QA-Furgón', cost: 8_000, acquisitionDate: '2026-11-01' })) as FixedAsset;
    await dataSource.transaction((manager) =>
      taxBooks.open(manager, van, { taxCategoryCode: null, method: 'STRAIGHT_LINE' as never, annualRate: 0.25, convention: 'FULL_MONTH', cost: 8_000, openingAccumulated: 0, openingThrough: null }),
    );
    const basis = async () => (await dataSource.getRepository(FixedAssetBook).findOneByOrFail({ fixedAssetId: van.id })).cost;
    const addition = { type: FixedAssetEventType.ADDITION, date: '2026-11-15', reason: 'QA estantería', amount: 2_000, capitalization: posted() };
    const added = await events.record(van.id, addition, organizationId, ACTOR);
    expect(added.taxBasisIncrease).toBe(2_000);
    expect(await basis()).toBe(10_000);
    await events.void(van.id, added.id, 'QA', organizationId, ACTOR);
    expect(await basis()).toBe(8_000);
    const apart = await events.record(van.id, { ...addition, addToTaxBasis: false }, organizationId, ACTOR);
    expect(apart.taxBasisIncrease).toBe(0);
    expect(await basis()).toBe(8_000);
  });
});
