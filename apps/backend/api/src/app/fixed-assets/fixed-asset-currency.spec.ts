import { numberSeriesFor } from '../shared/number-series/number-series.testing';
import { DataSource, EntityManager } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { testExchangeRateResolver } from '../currencies/exchange-rate-resolver.testing';
import { FixedAssetsService } from './fixed-assets.service';
import { FixedAssetCapitalizationService } from './capitalization.service';
import { FixedAssetCategoriesService } from './fixed-asset-categories.service';
import { FixedAssetEventsService } from './fixed-asset-events.service';
import { TaxBookService } from './tax-book.service';
import { DepreciationService } from './depreciation.service';
import { AssetPostingService } from './asset-posting.service';
import { DepreciationRunTrigger } from './entities/fixed-asset-depreciation-run.entity';
import { DepreciationMethod, FixedAsset, FixedAssetCapitalization } from './entities/fixed-asset.entity';
import { FixedAssetEventCapitalization, FixedAssetEventType } from './entities/fixed-asset-event.entity';
import { CreateFixedAssetDto } from './dto/fixed-asset.dto';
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
import { createTestOrganization, describeWithDb, openTestDataSource } from '../common/database/testing/integration-db';
import { SYSTEM_JOURNALS } from '../contracts/ledger-posting/system-journals';

/**
 * What an asset — and a cost added to one — was bought in (audit 2026-11-07, FINB-16), on a real
 * database and the real ledger: recorded at the spot rate of its day (IAS 21.21-22), never restated
 * for exchange (IAS 21.23(b)). Bought in a QA currency and paid from a bank account in it, the
 * acquisition's lines keep the foreign amount and the rate; through an entry already in that
 * currency, the asset takes the entry's currency and rate and no other; the cost is the amount at
 * the rate, to the cent the ledger converts to; the register's accounts are never revalued for
 * exchange; an addition carries its own; an edit before any charge settles it again.
 *
 * The currencies are QA codes of three letters no authority issues (QQD, QQE): the rate table is
 * global and other suites clear the real pairs they quote.
 */
describeWithDb('fixed-asset transaction currency', () => {
  jest.setTimeout(300_000);

  let dataSource: DataSource;
  let posting: AssetPostingService;
  let assets: FixedAssetsService;
  let categories: FixedAssetCategoriesService;
  let events: FixedAssetEventsService;
  let capitalization: FixedAssetCapitalizationService;
  let depreciation: DepreciationService;
  let organizationId: string;
  let generalJournalId: string;
  const account: Record<string, string> = {};
  const ACTOR = '11111111-1111-4111-8111-111111111111';
  const MANUAL = { trigger: DepreciationRunTrigger.MANUAL, ranByUserId: ACTOR } as const;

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

  /** A rate of the day, for one of this suite's own QA currencies. */
  const quote = (from: string, date: string, rate: number) =>
    dataSource.query(
      `INSERT INTO exchange_rate ("fromCurrency", "toCurrency", rate, date) VALUES ($1, 'DOP', $2, $3)
       ON CONFLICT ("fromCurrency", "toCurrency", date, rate_type) DO UPDATE SET rate = EXCLUDED.rate`,
      [from, rate, date],
    );

  beforeAll(async () => {
    dataSource = await openTestDataSource();
    organizationId = await createTestOrganization(dataSource, 'asset-currency');
    await dataSource.query(`UPDATE organizations SET country = 'DO', books_language = 'es' WHERE id = $1`, [organizationId]);
    const entries = new JournalEntriesService(
      dataSource.getRepository(JournalEntry),
      dataSource.getRepository(JournalEntryAttachment),
      dataSource,
      {} as never,
      { startApprovalProcess: jest.fn().mockResolvedValue(null), announcePending: jest.fn() } as never,
      new EventEmitter2(),
      { enforceLimit: jest.fn().mockResolvedValue(undefined) } as never,
      new JournalEntryNumberingService(numberSeriesFor(dataSource)),
      { recordWithManager: jest.fn().mockResolvedValue(undefined) } as never,
      testExchangeRateResolver(dataSource),
    );
    posting = new AssetPostingService(entries);
    const lookup = new JournalLookupService(dataSource.getRepository(Journal));
    const i18n = new I18nService();
    const narrative = new LedgerNarrativeService(i18n);
    const taxBooks = new TaxBookService(dataSource, i18n);
    depreciation = new DepreciationService(posting, new SchedulerLockService(dataSource), dataSource, settingsReader as never, lookup, taxBooks);
    capitalization = new FixedAssetCapitalizationService(dataSource, posting, lookup, narrative, testExchangeRateResolver(dataSource));
    assets = new FixedAssetsService(dataSource.getRepository(FixedAsset), dataSource, posting, lookup, depreciation, taxBooks, i18n, capitalization, numberSeriesFor(dataSource));
    categories = new FixedAssetCategoriesService(dataSource);
    events = new FixedAssetEventsService(dataSource, posting, lookup, depreciation, taxBooks, capitalization, narrative);

    for (const [code, name] of [
      ['QQD', 'QA Dólar de prueba'],
      ['QQE', 'QA Euro de prueba'],
    ]) {
      await dataSource.query(`INSERT INTO currency (name, code, symbol) VALUES ($1, $2, $2) ON CONFLICT DO NOTHING`, [name, code]);
    }
    await quote('QQD', '2026-01-10', 60);
    await quote('QQE', '2026-01-10', 65);
    await quote('QQD', '2026-02-05', 58.5);
    await quote('QQD', '2026-02-10', 61);

    await dataSource.getRepository(Ledger).save(
      dataSource.getRepository(Ledger).create({ organizationId, name: 'Libro principal', currency: 'DOP', isDefault: true, isActive: true }),
    );
    const journals = await dataSource.getRepository(Journal).save(
      [...Object.values(SYSTEM_JOURNALS).map((journal) => ({ organizationId, code: journal.code, name: journal.code, type: journal.type })), { organizationId, code: 'QA-GEN', name: 'QA General', type: 'GENERAL' }] as never,
    );
    generalJournalId = (journals as unknown as Journal[]).find((journal) => journal.code === 'QA-GEN')!.id;
    const periods = [];
    for (let index = 0; index < 18; index++) {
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
    const make = async (key: string, code: string, type: AccountType, category: AccountCategory, nature: AccountNature, extra: Partial<Account> = {}) => {
      const saved = await dataSource.getRepository(Account).save(
        dataSource.getRepository(Account).create({ organizationId, code, name: { es: key }, type, category, nature, isPostable: true, isActive: true, ...extra }),
      );
      account[key] = saved.id;
    };
    await make('bank', '1102', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT);
    await make('bankQQD', '1103', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT, { currency: 'QQD', fxTreatment: 'REVALUED' } as Partial<Account>);
    await make('bankQQE', '1104', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT, { currency: 'QQE', fxTreatment: 'REVALUED' } as Partial<Account>);
    await make('equipment', '1504', AccountType.ASSET, AccountCategory.NON_CURRENT_ASSET, AccountNature.DEBIT);
    await make('accumulated', '1591', AccountType.ASSET, AccountCategory.NON_CURRENT_ASSET, AccountNature.CREDIT);
    await make('revaluedEquipment', '1599', AccountType.ASSET, AccountCategory.NON_CURRENT_ASSET, AccountNature.DEBIT, { fxTreatment: 'REVALUED' } as Partial<Account>);
    await make('dollarEquipment', '1598', AccountType.ASSET, AccountCategory.NON_CURRENT_ASSET, AccountNature.DEBIT, { currency: 'QQD' } as Partial<Account>);
    await make('retained', '3300', AccountType.EQUITY, AccountCategory.RETAINED_EARNINGS, AccountNature.CREDIT);
    await make('depreciation', '5201', AccountType.EXPENSE, AccountCategory.OPERATING_EXPENSE, AccountNature.DEBIT);
    await dataSource.query(
      `INSERT INTO "organization_settings" ("organization_id", "base_currency", "default_depreciation_expense_account_id", "default_accumulated_depreciation_account_id", "default_retained_earnings_account_id")
       VALUES ($1, 'DOP', $2, $3, $4)`,
      [organizationId, account['depreciation'], account['accumulated'], account['retained']],
    );
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    await dataSource.query(`DELETE FROM organizations WHERE id = $1`, [organizationId]);
    await dataSource.query(`DELETE FROM exchange_rate WHERE "fromCurrency" IN ('QQD', 'QQE')`);
    await dataSource.destroy();
  });

  const register = (dto: Partial<CreateFixedAssetDto> & Pick<CreateFixedAssetDto, 'name'>) =>
    assets.create(
      {
        acquisitionDate: '2026-01-10',
        usefulLifeMonths: 60,
        depreciationMethod: DepreciationMethod.STRAIGHT_LINE,
        depreciationConvention: 'FULL_MONTH',
        assetAccountId: account['equipment'],
        accumulatedDepreciationAccountId: account['accumulated'],
        capitalization: { method: FixedAssetCapitalization.POSTED, offsetAccountId: account['bankQQD'] },
        ...dto,
      } as CreateFixedAssetDto,
      organizationId,
      ACTOR,
    );
  const run = (through: string) => depreciation.runMonthlyDepreciation(organizationId, through, MANUAL);
  const reload = (id: string) => dataSource.getRepository(FixedAsset).findOneByOrFail({ id });
  /** The lines of an entry, as the ledger keeps them: the books' amounts and the foreign ones. */
  const linesOf = async (entryId: string) =>
    (
      await dataSource.query<Array<{ account_id: string; debit: string; credit: string; currency_code: string | null; fd: string | null; fc: string | null; exchange_rate: string | null }>>(
        `SELECT "account_id", "debit"::text, "credit"::text, "currency_code", "foreign_currency_debit"::text AS fd, "foreign_currency_credit"::text AS fc, "exchange_rate"::text
           FROM "journal_entry_lines" WHERE "journal_entry_id" = $1`,
        [entryId],
      )
    )
      .map((line) => ({
        account: Object.keys(account).find((key) => account[key] === line.account_id),
        debit: Number(line.debit),
        credit: Number(line.credit),
        currency: line.currency_code,
        foreign: Number(line.fd ?? 0) + Number(line.fc ?? 0),
        rate: line.exchange_rate === null ? null : Number(line.exchange_rate),
      }))
      .sort((a, b) => b.debit - a.debit || b.credit - a.credit);
  /** A manual entry, in a currency of its own when named. */
  const post = (date: string, lines: Array<[key: string, debit: number, credit: number]>, currency?: { code: string; rate: number }): Promise<JournalEntry> =>
    dataSource.transaction((manager) =>
      posting.createWithManager(
        manager,
        {
          date,
          description: 'QA compra',
          journalId: generalJournalId,
          ...(currency ? { currencyCode: currency.code, exchangeRate: currency.rate } : {}),
          lines: lines.map(([key, debit, credit]) => ({ accountId: account[key], debit, credit })),
        } as CreateJournalEntryDto,
        organizationId,
        { actorUserId: ACTOR },
      ),
    );

  let server: FixedAsset;

  it('bought in a foreign currency and paid from a bank in it: the cost at the day\'s rate, the foreign amount kept on its lines, depreciated in the books\' currency', async () => {
    server = (await register({ name: 'QA-Servidor', transactionCurrency: 'QQD', transactionAmount: 1_000 })) as FixedAsset;
    expect(server).toMatchObject({ cost: 60_000, transactionCurrency: 'QQD', transactionAmount: 1_000, transactionRate: 60 });
    expect(await linesOf(server.capitalizationEntryId as string)).toEqual([
      { account: 'equipment', debit: 60_000, credit: 0, currency: 'QQD', foreign: 1_000, rate: 60 },
      { account: 'bankQQD', debit: 0, credit: 60_000, currency: 'QQD', foreign: 1_000, rate: 60 },
    ]);
    // Never restated: depreciated on the cost it was recorded at, in the books' currency.
    await run('2026-01-31');
    const [charge] = await dataSource.query<Array<{ amount: string; journal_entry_id: string }>>(
      `SELECT "amount"::text, "journal_entry_id" FROM "fixed_asset_depreciations" WHERE "fixed_asset_id" = $1`,
      [server.id],
    );
    expect(Number(charge.amount)).toBe(1_000);
    expect((await linesOf(charge.journal_entry_id)).every((line) => line.currency === null || line.currency === 'DOP')).toBe(true);
  });

  it('the cost is the amount at the rate; a rate stated is held to the day\'s quote; the books\' currency is no foreign one', async () => {
    const refused = (dto: Partial<CreateFixedAssetDto>) => register({ name: 'QA-Rechazado', ...dto }).then(() => null, (error: { messageKey?: string; params?: Record<string, unknown> }) => error);
    expect(await refused({ transactionCurrency: 'QQD', transactionAmount: 1_000, cost: 59_000 })).toMatchObject({
      messageKey: 'fixed_assets.transaction_cost_mismatch',
      params: { cost: 59_000, amount: 1_000, currency: 'QQD', rate: 60, expected: 60_000 },
    });
    expect(await refused({ transactionCurrency: 'QQD', transactionAmount: 1_000, transactionRate: 70 })).toMatchObject({ messageKey: 'currencies.stated_rate_requested_deviates_too_far' });
    expect(await refused({ transactionCurrency: 'DOP', transactionAmount: 1_000 })).toMatchObject({ messageKey: 'fixed_assets.transaction_currency_is_functional' });
    expect(await refused({ transactionAmount: 1_000, cost: 60_000 })).toMatchObject({ messageKey: 'fixed_assets.transaction_currency_required' });
    expect(await refused({ transactionCurrency: 'QQZ', transactionAmount: 1_000 })).toMatchObject({ messageKey: 'fixed_assets.currency_not_found', params: { currency: 'QQZ' } });
    // A dollar bank takes dollar lines only: neither a purchase in the books' currency nor one in another.
    expect(await refused({ cost: 5_000 })).toMatchObject({ messageKey: 'fixed_assets.offset_account_currency', params: { code: '1103', currency: 'QQD', transactionCurrency: 'DOP' } });
    expect(await refused({ transactionCurrency: 'QQE', transactionAmount: 100 })).toMatchObject({
      messageKey: 'fixed_assets.offset_account_currency',
      params: { currency: 'QQD', transactionCurrency: 'QQE' },
    });
    // From the books' bank, a dollar purchase is posted in pesos there and in dollars on the asset.
    const projector = await register({ name: 'QA-Proyector', transactionCurrency: 'QQD', transactionAmount: 500, capitalization: { method: FixedAssetCapitalization.POSTED, offsetAccountId: account['bank'] } });
    expect(await linesOf(projector.capitalizationEntryId as string)).toEqual([
      { account: 'equipment', debit: 30_000, credit: 0, currency: 'QQD', foreign: 500, rate: 60 },
      { account: 'bank', debit: 0, credit: 30_000, currency: null, foreign: 0, rate: null },
    ]);
  });

  it('bought through an entry in a foreign currency: its currency and its rate, never another', async () => {
    const purchase = await post('2026-02-05', [['equipment', 2_000, 0], ['bankQQD', 0, 2_000]], { code: 'QQD', rate: 58.5 });
    const fromEntry = { method: FixedAssetCapitalization.JOURNAL_ENTRY as const, journalEntryId: purchase.id };
    // The cost alone gives the amount back: exactly 1 000 at 58.5.
    const desk = await register({ name: 'QA-Escritorio', acquisitionDate: '2026-02-05', cost: 58_500, capitalization: fromEntry });
    expect(desk).toMatchObject({ cost: 58_500, transactionCurrency: 'QQD', transactionAmount: 1_000, transactionRate: 58.5, capitalizationEntryId: purchase.id });
    const refused = (dto: Partial<CreateFixedAssetDto>) =>
      register({ name: 'QA-Rechazado', acquisitionDate: '2026-02-05', capitalization: fromEntry, ...dto }).then(() => null, (error: { messageKey?: string; params?: Record<string, unknown> }) => error);
    expect(await refused({ cost: 1_000, transactionCurrency: 'QQE' })).toMatchObject({ messageKey: 'fixed_assets.transaction_currency_differs_from_source', params: { currency: 'QQD' } });
    expect(await refused({ cost: 1_000, transactionCurrency: 'QQD', transactionRate: 60 })).toMatchObject({ messageKey: 'fixed_assets.transaction_rate_differs_from_source', params: { rate: 58.5 } });
    // A cost that is no amount at the rate: the amount must be said.
    expect(await refused({ cost: 1_000.37 })).toMatchObject({ messageKey: 'fixed_assets.transaction_amount_required', params: { currency: 'QQD' } });
    // Stated, the amount decides: 17.10 at 58.5 is 1 000.35.
    expect(await register({ name: 'QA-Lámpara', acquisitionDate: '2026-02-05', transactionAmount: 17.1, capitalization: fromEntry })).toMatchObject({ cost: 1_000.35, transactionAmount: 17.1 });
    // An entry in the books' currency was a purchase in it.
    const local = await post('2026-02-05', [['equipment', 5_000, 0], ['bank', 0, 5_000]]);
    expect(
      await register({ name: 'QA-Rechazado', acquisitionDate: '2026-02-05', transactionCurrency: 'QQD', transactionAmount: 50, capitalization: { method: FixedAssetCapitalization.JOURNAL_ENTRY, journalEntryId: local.id } }).then(
        () => null,
        (error: { messageKey?: string; params?: Record<string, unknown> }) => error,
      ),
    ).toMatchObject({ messageKey: 'fixed_assets.transaction_currency_differs_from_source', params: { currency: 'DOP' } });
  });

  it('the accounts the register carries an asset on are never revalued for exchange, nor locked to another currency', async () => {
    await expect(register({ name: 'QA-Rechazado', cost: 1_000, assetAccountId: account['revaluedEquipment'], capitalization: { method: FixedAssetCapitalization.POSTED, offsetAccountId: account['bank'] } })).rejects.toMatchObject({
      messageKey: 'fixed_assets.register_account_revalued',
      params: { code: '1599' },
    });
    await expect(register({ name: 'QA-Rechazado', cost: 1_000, assetAccountId: account['dollarEquipment'], capitalization: { method: FixedAssetCapitalization.POSTED, offsetAccountId: account['bank'] } })).rejects.toMatchObject({
      messageKey: 'fixed_assets.register_account_has_currency',
      params: { code: '1598', currency: 'QQD' },
    });
    await expect(
      categories.create({ code: 'qa-rev', name: 'QA-Revaluada', usefulLifeMonths: 60, assetAccountId: account['revaluedEquipment'] } as never, organizationId),
    ).rejects.toMatchObject({ messageKey: 'fixed_assets.register_account_revalued' });
  });

  it('a cost added later, bought in a foreign currency, carries its own currency and the rate of its day', async () => {
    const added = await events.record(
      server.id,
      {
        type: FixedAssetEventType.ADDITION,
        date: '2026-02-10',
        reason: 'QA memoria adicional',
        transactionCurrency: 'QQD',
        transactionAmount: 200,
        capitalization: { method: FixedAssetEventCapitalization.POSTED, offsetAccountId: account['bankQQD'] },
      },
      organizationId,
      ACTOR,
    );
    expect(added).toMatchObject({ amount: 12_200, transactionCurrency: 'QQD', transactionAmount: 200, transactionRate: 61 });
    expect(await linesOf(added.journalEntryId as string)).toEqual([
      { account: 'equipment', debit: 12_200, credit: 0, currency: 'QQD', foreign: 200, rate: 61 },
      { account: 'bankQQD', debit: 0, credit: 12_200, currency: 'QQD', foreign: 200, rate: 61 },
    ]);
    expect(await reload(server.id)).toMatchObject({ cost: 72_200, transactionAmount: 1_000, transactionRate: 60 });
  });

  it('edited before anything is charged, the amount moves the cost and the acquisition is posted again; once charged, it is fixed', async () => {
    const tablet = await register({ name: 'QA-Tableta', acquisitionDate: '2026-02-05', transactionCurrency: 'QQD', transactionAmount: 300, capitalization: { method: FixedAssetCapitalization.POSTED, offsetAccountId: account['bankQQD'] } });
    expect(tablet).toMatchObject({ cost: 17_550, transactionRate: 58.5 });
    const first = tablet.capitalizationEntryId as string;
    const edited = await assets.update(tablet.id, { transactionAmount: 400 }, organizationId, ACTOR);
    expect(edited).toMatchObject({ cost: 23_400, transactionAmount: 400, transactionRate: 58.5 });
    expect(edited.capitalizationEntryId).not.toBe(first);
    expect(await linesOf(edited.capitalizationEntryId as string)).toEqual([
      { account: 'equipment', debit: 23_400, credit: 0, currency: 'QQD', foreign: 400, rate: 58.5 },
      { account: 'bankQQD', debit: 0, credit: 23_400, currency: 'QQD', foreign: 400, rate: 58.5 },
    ]);
    const [{ is_reversed }] = await dataSource.query<Array<{ is_reversed: boolean }>>(`SELECT "is_reversed" FROM "journal_entries" WHERE "id" = $1`, [first]);
    expect(is_reversed).toBe(true);
    await run('2026-02-28');
    await expect(assets.update(tablet.id, { transactionRate: 59 }, organizationId, ACTOR)).rejects.toMatchObject({ messageKey: 'fixed_assets.valuation_locked_after_depreciation' });
    // The register and the ledger agree, the foreign lines read in the books' currency: what differs
    // is the rest of the purchases nobody registered — 57 499.65 of the entry in dollars, and the
    // 5 000 of the one in pesos —, untraced, to the cent.
    const report = await capitalization.reconciliation(organizationId, '2026-02-28');
    expect(report.accounts.map((row) => [row.code, Math.round(row.difference * 100), Math.round((row.untraced - row.unlinked) * 100)])).toEqual([
      ['1504', 6_249_965, 6_249_965],
      ['1591', 0, 0],
    ]);
  });
});
