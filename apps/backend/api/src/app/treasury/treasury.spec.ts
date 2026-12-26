import { setCompanySettings } from '../common/database/testing/company-settings';
import { accountDeterminationFor, ledgerPostingFor } from '../journal-entries/contracts/ledger-posting.testing';
import { numberSeriesFor } from '../shared/number-series/number-series.testing';
import { BanksService } from './banks.service';
import { Bank } from './entities/bank.entity';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Organization } from '../organizations/entities/organization.entity';
import { Ledger } from '../accounting/entities/ledger.entity';
import { Journal } from '../journal-entries/entities/journal.entity';
import { Account } from '../chart-of-accounts/entities/account.entity';
import { ExchangeRate } from '../currencies/entities/exchange-rate.entity';
import {
  AccountCategory,
  AccountNature,
  AccountRole,
  AccountType,
} from '../chart-of-accounts/enums/account-enums';
import {
  AccountingPeriod,
  PeriodStatus,
} from '../accounting/entities/accounting-period.entity';
import { JournalEntry } from '../journal-entries/entities/journal-entry.entity';
import { JournalEntryAttachment } from '../journal-entries/entities/journal-entry-attachment.entity';
import { JournalEntriesService } from '../journal-entries/journal-entries.service';
import { JournalEntryNumberingService } from '../journal-entries/journal-entry-numbering.service';
import { AuditTrailService } from '../audit/audit.service';
import { ChangeAuditAdapter } from '../audit/access-audit.adapter';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { AccountBalancesService } from '../chart-of-accounts/account-balances.service';
import { ExchangeRateResolver } from '../currencies/exchange-rate-resolver.service';
import { testExchangeRateResolver } from '../currencies/exchange-rate-resolver.testing';
import { FiscalCalendarService } from '../accounting/fiscal-calendar.service';
import { FiscalYear } from '../accounting/entities/fiscal-year.entity';
import { TreasuryService } from './treasury.service';
import { BankAccount, BankAccountType } from './entities/bank-account.entity';
import { CreateBankTransferDto } from './dto/create-bank-transfer.dto';
import {
  AppRoleHarness,
  describeWithDb,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * Treasury: bank accounts, cash position, transfers.
 *
 * None of this could be tested before, because none of it existed: there was no bank account
 * entity, no cash position, and the one transfer endpoint moved a number between two rows of the
 * chart of accounts. The assertions that matter here are that a cross-currency transfer balances
 * (its two sides are different amounts, and the difference is a realised exchange effect that has
 * to be booked, not absorbed), that a bank charge is an expense rather than netted into the forex
 * account, and that the account number never leaves the server in full.
 */
/**
 * The foreign currency this suite publishes rates for.
 *
 * Rates are not tenant-scoped — what a currency was worth on a day is a fact about the market —
 * so the `exchange_rate` table is shared by every suite Jest runs in parallel. Each suite that
 * publishes rates therefore owns a pair of its own: payables EUR→DOP, receipts GBP→DOP, treasury
 * USD→DOP. Two suites writing the same pair for the same day either collide on
 * `UQ_exchange_rate_pair_date_type` or, worse, overwrite one another's rate and change the other's
 * expected figures — which is exactly what made these three fail intermittently.
 */
const FOREIGN = 'USD';

describeWithDb('treasury', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let treasury: TreasuryService;
  let balances: AccountBalancesService;
  // En el ámbito del describe para que las pruebas usen LA MISMA instancia que recibió el
  // servicio, en vez de entrar en su campo privado por el nombre.
  let entries: JournalEntriesService;

  let organizationId: string;
  let banks: BanksService;
  let ledgerId: string;
  const account: Record<string, string> = {};

  const ACTOR = '33333333-3333-4333-8333-333333333333';

  beforeAll(async () => {
    db = await openAppRoleHarness();

    const audit = new AuditTrailService(db.uow.getRepository(AuditLog));
    balances = new AccountBalancesService(db.uow);
    entries = new JournalEntriesService(
      db.uow.getRepository(JournalEntry),
      db.uow.getRepository(JournalEntryAttachment),
      db.uow,
      {} as never,
      {} as never,
      { startApprovalProcess: jest.fn().mockResolvedValue(null), announcePending: jest.fn() } as never,
      new EventEmitter2(),
      { enforceLimit: jest.fn().mockResolvedValue(undefined) } as never,
      new JournalEntryNumberingService(numberSeriesFor(db.uow)),
      new ChangeAuditAdapter(audit),
      testExchangeRateResolver(db.uow),
    );

    banks = new BanksService(db.uow.getRepository(Bank), db.uow.getRepository(BankAccount));
    treasury = new TreasuryService(
      db.uow.getRepository(BankAccount),
      ledgerPostingFor(db.uow, entries),
      accountDeterminationFor(),
      balances,
      testExchangeRateResolver(db.uow),
      // El calendario fiscal dejó de recibir el repositorio de empresas al moverse a `accounting/`:
      // lee el inquilino por el DataSource. Con la firma vieja el spec no compilaba.
      new FiscalCalendarService(db.uow.getRepository(FiscalYear), db.uow),
      db.uow,
      banks,
    );
  });

  afterAll(async () => {
    await db?.close();
  });

  beforeEach(async () => {
    const org = await db.admin.getRepository(Organization).save(
      db.uow.getRepository(Organization).create({
        legalName: `TR ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timezone: 'America/Santo_Domingo',
      }),
    );
    organizationId = org.id;

    const ledger = await db.admin.getRepository(Ledger).save(
      db.uow.getRepository(Ledger).create({
        organizationId,
        name: 'Principal',
        currency: 'DOP',
        isDefault: true,
        isActive: true,
      }),
    );
    ledgerId = ledger.id;

    await db.admin
      .getRepository(Journal)
      .save([
        { organizationId, code: 'BANCOS', name: 'Bancos', type: 'BANK' as const },
      ]);

    const make = async (
      key: string,
      code: string,
      type: AccountType,
      category: AccountCategory,
      nature: AccountNature,
      systemRole: AccountRole | null = null,
      isPostable = true,
    ) => {
      const saved = await db.admin.getRepository(Account).save(
        db.uow.getRepository(Account).create({
          organizationId,
          code,
          name: { es: code },
          type,
          category,
          nature,
          systemRole,
          isPostable,
          isActive: true,
        }),
      );
      account[key] = saved.id;
    };

    await make('bankDop', '1102', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT, AccountRole.BANK);
    await make('bankUsd', '1103', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT);
    await make('cash', '1101', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT);
    await make('fees', '5210', AccountType.EXPENSE, AccountCategory.OPERATING_EXPENSE, AccountNature.DEBIT);
    await make('forex', '5901', AccountType.EXPENSE, AccountCategory.NON_OPERATING_EXPENSE, AccountNature.DEBIT, AccountRole.FOREX_GAIN_LOSS);
    await make('grouping', '11', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT, null, false);
    // Where an opening balance's counterpart goes: opening-balance equity, in a real chart.
    await make('equity', '3150', AccountType.EQUITY, AccountCategory.OWNERS_EQUITY, AccountNature.CREDIT);

    await setCompanySettings(db.admin, organizationId, {
        baseCurrency: 'DOP',
        defaultBankFeesAccountId: account['fees'],
        defaultForexGainLossAccountId: account['forex'],
      });

    await db.admin.getRepository(AccountingPeriod).save([
      { organizationId, name: 'Marzo 2026', startDate: '2026-03-01' as unknown as Date, endDate: '2026-03-31' as unknown as Date, status: PeriodStatus.OPEN },
    ]);
  });

  afterEach(async () => {
    await db.admin
      .getRepository(Organization)
      .delete({ id: organizationId });
    // Scoped to the pair this suite publishes. `DELETE FROM "exchange_rate"` with no predicate
    // deletes every other suite's rates as well, and Jest runs suites in parallel workers against
    // one database — so an unscoped delete here made the consolidation and exchange-rate suites
    // fail intermittently with "no rate found" for pairs they had just inserted.
    await db.admin.query(
      'DELETE FROM "exchange_rate" WHERE "fromCurrency" = $1 AND "toCurrency" = $2',
      [FOREIGN, 'DOP'],
    );
  });

  const openAccount = (overrides: Partial<Parameters<TreasuryService['createBankAccount']>[0]> = {}) =>
    treasury.createBankAccount(
      {
        name: 'Popular corriente',
        bankName: 'Banco Popular',
        accountNumber: '7901234567',
        accountType: BankAccountType.CHECKING,
        currencyCode: 'DOP',
        glAccountId: account['bankDop'],
        ...overrides,
      } as never,
      organizationId,
      ACTOR,
    );

  const signedBalance = async (key: string, asOf = '2026-03-31') =>
    (await balances.balancesAsOf({ organizationId, ledgerId, asOf })).get(account[key]) ?? 0;

  // ── bank catalogue: official list and retired BICs ────────────────────────

  describe('bank catalogue reference import', () => {
    const setCountry = (country: string | null) =>
      db.admin.getRepository(Organization).update({ id: organizationId }, { country });

    it('offers nothing where the product ships no list for the country', () =>
      db.asTenant(organizationId, async () => {
        await setCountry('MX');
        await expect(banks.referenceStatus(organizationId)).resolves.toEqual({ country: 'MX', available: 0, missing: 0 });
        await expect(banks.importReference(organizationId)).resolves.toEqual({ country: 'MX', added: 0, skipped: 0 });
        await setCountry(null);
        await expect(banks.referenceStatus(organizationId)).resolves.toMatchObject({ country: null, available: 0 });
      }));

    it('adds the Dominican list with only what an official source confirms, once', () =>
      db.asTenant(organizationId, async () => {
        await setCountry('DO');
        await expect(banks.referenceStatus(organizationId)).resolves.toEqual({ country: 'DO', available: 43, missing: 43 });

        await expect(banks.importReference(organizationId)).resolves.toEqual({ country: 'DO', added: 43, skipped: 0 });
        const list = await banks.findAll(organizationId);
        const byName = new Map(list.map((bank) => [bank.name, bank]));
        expect(list).toHaveLength(43);
        expect(byName.get('Banco Popular')).toMatchObject({
          legalName: 'Banco Popular Dominicano, S. A. - Banco Múltiple',
          kind: 'multiple_bank',
          swiftBic: 'BPDODOSX',
          localCode: 'BPDODOSXXXX',
          taxId: '101010632',
          countryCode: 'DO',
          isActive: true,
        });
        // No RNC on its SB page: left empty rather than guessed.
        expect(byName.get('Banco BHD')).toMatchObject({ swiftBic: 'BCBHDOSD', taxId: null });
        // A passive BIC is not a SWIFT address; the BCRD participant code is kept.
        expect(byName.get('Asociación Duarte')).toMatchObject({ swiftBic: null, localCode: 'ADUADOS1XXX' });
        // Directories disagree and nothing official settles it.
        expect(byName.get('Banco Adopem')).toMatchObject({ swiftBic: null, localCode: null, taxId: '103003109' });

        // Idempotent: a second run adds nothing.
        await expect(banks.importReference(organizationId)).resolves.toEqual({ country: 'DO', added: 0, skipped: 43 });
        await expect(banks.referenceStatus(organizationId)).resolves.toMatchObject({ missing: 0 });
        expect(await db.uow.getRepository(Bank).count({ where: { organizationId } })).toBe(43);
      }));

    it('never overwrites or duplicates a bank the company already keeps, whatever it called it', () =>
      db.asTenant(organizationId, async () => {
        await setCountry('DO');
        // Typed by hand: the legal name in capitals without accents, a nickname with only the BIC,
        // and one known only by its RNC.
        const mine = await banks.create({ name: 'BANCO POPULAR DOMINICANO, S.A. - BANCO MULTIPLE', localCode: 'MINE' }, organizationId);
        const bic = await banks.create({ name: 'Mi banco de nómina', swiftBic: 'BRRDDOSDXXX' }, organizationId);
        const rnc = await banks.create({ name: 'Cooperativa X', taxId: '1-01-74527-4' }, organizationId);

        await expect(banks.importReference(organizationId)).resolves.toEqual({ country: 'DO', added: 40, skipped: 3 });

        const all = await banks.findAll(organizationId);
        expect(all).toHaveLength(43);
        expect(all.find((bank) => bank.id === mine.id)).toMatchObject({ name: mine.name, swiftBic: null, localCode: 'MINE', legalName: null });
        expect(all.find((bank) => bank.id === bic.id)).toMatchObject({ name: 'Mi banco de nómina', swiftBic: 'BRRDDOSDXXX' });
        expect(all.find((bank) => bank.id === rnc.id)).toMatchObject({ name: 'Cooperativa X', kind: null });
        expect(all.some((bank) => ['Banco Popular', 'Banreservas', 'Banco Ademi'].includes(bank.name))).toBe(false);
      }));

    it('keeps each tenant\'s import to itself', () =>
      db.asTenant(organizationId, async () => {
        await setCountry('DO');
        const other = await db.admin.getRepository(Organization).save(
          db.uow.getRepository(Organization).create({ legalName: `TR other ${Date.now()}`, timezone: 'America/Santo_Domingo', country: 'DO' }),
        );
        // The other company imports in its own unit of work, as its own request would.
        await db.asTenant(other.id, () => banks.importReference(other.id));
        await expect(banks.referenceStatus(organizationId)).resolves.toMatchObject({ missing: 43 });
        await db.admin.getRepository(Bank).delete({ organizationId: other.id });
        await db.admin.getRepository(Organization).delete({ id: other.id });
      }));

    it('refuses a retired BIC on create and on change, naming the successor when there is one', () =>
      db.asTenant(organizationId, async () => {
        await expect(banks.create({ name: 'QA Bellbank', swiftBic: 'BELNDOSD' }, organizationId)).rejects.toMatchObject({
          messageKey: 'treasury.bank_bic_replaced',
        });
        await expect(banks.create({ name: 'QA Bancamérica', swiftBic: 'ahcsdosdxxx' }, organizationId)).rejects.toMatchObject({
          messageKey: 'treasury.bank_bic_retired',
        });
        const bank = await banks.create({ name: 'QA BHD', swiftBic: 'BCBHDOSD', kind: 'multiple_bank' }, organizationId);
        await expect(banks.update(bank.id, { swiftBic: 'BPYMDOS1' }, organizationId)).rejects.toMatchObject({
          messageKey: 'treasury.bank_bic_replaced',
        });
        await expect(banks.update(bank.id, { legalName: '  Banco Múltiple BHD, S. A. ', taxId: '' }, organizationId)).resolves.toMatchObject({
          swiftBic: 'BCBHDOSD',
          legalName: 'Banco Múltiple BHD, S. A.',
          taxId: null,
          kind: 'multiple_bank',
        });
      }));
  });

  // ── bank accounts ──────────────────────────────────────────────────────────

  describe('bank accounts', () => {
    it('refuses a control account that belongs to another tenant', () =>
      db.asTenant(organizationId, async () => {
        const other = await db.admin.getRepository(Organization).save(
          db.uow.getRepository(Organization).create({
            legalName: `TR other ${Date.now()}`,
            timezone: 'America/Santo_Domingo',
          }),
        );
        const foreign = await db.admin.getRepository(Account).save(
          db.uow.getRepository(Account).create({
            organizationId: other.id,
            code: '1102',
            name: { es: 'Banco ajeno' },
            type: AccountType.ASSET,
            category: AccountCategory.CURRENT_ASSET,
            nature: AccountNature.DEBIT,
            isPostable: true,
            isActive: true,
          }),
        );

        await expect(openAccount({ glAccountId: foreign.id } as never)).rejects.toThrow();

        await db.admin.getRepository(Organization).delete({ id: other.id });
      }));

    it('refuses a grouping account, which cannot take movements', () =>
      db.asTenant(organizationId, async () => {
        await expect(
          openAccount({ glAccountId: account['grouping'] } as never),
        ).rejects.toThrow();
      }));

    it('normalises the currency code', () =>
      db.asTenant(organizationId, async () => {
        const saved = await openAccount({ currencyCode: 'usd' } as never);
        expect(saved.currencyCode).toBe('USD');
      }));

    it('never changes the currency or the control account of an account with history', () =>
      db.asTenant(organizationId, async () => {
        const saved = await openAccount();
        const updated = await treasury.updateBankAccount(
          saved.id,
          {
            name: 'Popular corriente (renombrada)',
            // Both of these are deliberately absent from UpdateBankAccountDto; a body carrying
            // them anyway must not move movements already measured against them.
            currencyCode: 'USD',
            glAccountId: account['cash'],
          } as never,
          organizationId,
        );

        expect(updated.name).toBe('Popular corriente (renombrada)');
        expect(updated.currencyCode).toBe('DOP');
        expect(updated.glAccountId).toBe(account['bankDop']);
      }));

    /**
     * A dollar bank account's ledger account takes dollars only (FIN-AC-03). It is locked to the
     * bank's currency and marked as money, so the close restates it; the posting refuses any other
     * currency on it, and no other bank account can bring a second one.
     */
    describe('its ledger account, locked to its currency', () => {
      const dollars = (over: Record<string, unknown> = {}) =>
        openAccount({ name: 'Reservas USD', accountNumber: '7900000001', currencyCode: 'USD', glAccountId: account['bankUsd'], ...over } as never);

      /** A movement on `accountId` against cash, as treasury posts one. */
      const post = async (accountId: string, line: Record<string, unknown> = {}) => {
        const journal = await db.uow.getRepository(Journal).findOneByOrFail({ organizationId, code: 'BANCOS' });
        return db.uow.transaction((manager) =>
          entries.createWithManager(
            manager,
            {
              date: '2026-03-05',
              description: 'Depósito',
              journalId: journal.id,
              lines: [
                { accountId, debit: 5_875, credit: 0, valuations: [{ ledgerId, debit: 5_875, credit: 0 }], ...line },
                { accountId: account['equity'], debit: 0, credit: 5_875, valuations: [{ ledgerId, debit: 0, credit: 5_875 }] },
              ],
            } as never,
            organizationId,
            { actorUserId: ACTOR, systemReason: 'test' },
          ),
        );
      };

      it('marks it as money in the bank’s currency, and refuses a line in another currency', () =>
        db.asTenant(organizationId, async () => {
          await dollars();
          await expect(db.uow.getRepository(Account).findOneByOrFail({ id: account['bankUsd'] })).resolves.toMatchObject({
            currency: 'USD',
            fxTreatment: 'REVALUED',
          });

          await expect(post(account['bankUsd'])).rejects.toMatchObject({
            messageKey: 'journal_entries.line_currency_differs_from_account',
            params: { code: '1103', accountCurrency: 'USD', lineCurrency: 'DOP' },
          });
          await expect(
            post(account['bankUsd'], { currencyCode: 'USD', foreignCurrencyDebit: 100, foreignCurrencyCredit: 0, exchangeRate: 58.75 }),
          ).resolves.toBeDefined();
        }));

      it('will not give it a second currency through another bank account', () =>
        db.asTenant(organizationId, async () => {
          await dollars();
          await expect(dollars({ name: 'Reservas EUR', accountNumber: '7900000002', currencyCode: 'EUR' })).rejects.toMatchObject({
            messageKey: 'treasury.ledger_account_currency_differs',
            params: { code: '1103', accountCurrency: 'USD', currency: 'EUR' },
          });

          // A bank account opened before ledger accounts were locked counts all the same.
          await db.admin.query(`UPDATE accounts SET currency = NULL WHERE id = $1`, [account['bankUsd']]);
          await expect(dollars({ name: 'Reservas EUR', accountNumber: '7900000002', currencyCode: 'EUR' })).rejects.toMatchObject({
            messageKey: 'treasury.ledger_account_shared_across_currencies',
            params: { code: '1103', currency: 'USD' },
          });
        }));

      it('will not lock one that already holds lines in another currency', () =>
        db.asTenant(organizationId, async () => {
          await post(account['cash']);
          await expect(
            openAccount({ name: 'Caja USD', accountNumber: '7900000003', currencyCode: 'USD', glAccountId: account['cash'] } as never),
          ).rejects.toMatchObject({
            messageKey: 'treasury.ledger_account_holds_other_currencies',
            params: { code: '1101', currency: 'USD' },
          });
        }));
    });

    it('does not find another tenant\'s bank account', () =>
      db.asTenant(organizationId, async () => {
        const saved = await openAccount();
        const other = await db.admin.getRepository(Organization).save(
          db.uow.getRepository(Organization).create({
            legalName: `TR other ${Date.now()}`,
            timezone: 'America/Santo_Domingo',
          }),
        );

        await expect(treasury.findBankAccount(saved.id, other.id)).rejects.toThrow();

        await db.admin.getRepository(Organization).delete({ id: other.id });
      }));
  });

  // ── cash position ──────────────────────────────────────────────────────────

  describe('cash position', () => {
    it('masks the account number and reports the control account balance', () =>
      db.asTenant(organizationId, async () => {
        await openAccount();

        await db.admin.query(
          `INSERT INTO "bank_accounts" ("organization_id", "name", "account_number", "account_type",
             "currency_code", "gl_account_id")
           VALUES ($1, 'Caja chica', NULL, 'CASH', 'DOP', $2)`,
          [organizationId, account['cash']],
        );

        const journal = await db.uow
          .getRepository(Journal)
          .findOneByOrFail({ organizationId, code: 'BANCOS' });
        await db.uow.transaction((manager) =>
          // La MISMA instancia que se le pasó al servicio, en vez de entrar en su campo privado por
          // el nombre. El campo pasó a llamarse `posting` al introducirse `AccountingPostingPort`, y
          // el spec siguió buscando `journalEntriesService`: encontraba `undefined` y reventaba al
          // llamar al método. Alcanzar lo privado por su nombre se rompe con cada renombrado; usar
          // lo que ya está en el ámbito, no.
          entries.createWithManager(
              manager,
              {
                date: '2026-03-05',
                description: 'Depósito inicial',
                journalId: journal.id,
                lines: [
                  {
                    accountId: account['bankDop'],
                    debit: 250_000,
                    credit: 0,
                    valuations: [{ ledgerId, debit: 250_000, credit: 0 }],
                  },
                  {
                    accountId: account['cash'],
                    debit: 0,
                    credit: 250_000,
                    valuations: [{ ledgerId, debit: 0, credit: 250_000 }],
                  },
                ],
              } as never,
              organizationId,
              { actorUserId: ACTOR, systemReason: 'test' },
            ),
        );

        const position = await treasury.cashPosition(organizationId, '2026-03-31');

        const popular = position.accounts.find((row) => row.name === 'Popular corriente');
        expect(popular?.accountNumberMasked).toBe('••••4567');
        expect(popular?.balanceInBaseCurrency).toBe(250_000);

        const petty = position.accounts.find((row) => row.name === 'Caja chica');
        expect(petty?.accountNumberMasked).toBeNull();
        expect(petty?.balanceInBaseCurrency).toBe(-250_000);

        // The two net to zero. A cash position that double-counted would show 250,000.
        expect(position.total).toBe(0);
        expect(position.baseCurrency).toBe('DOP');
      }));

    it('counts a shared control account once, not once per bank account', () =>
      db.asTenant(organizationId, async () => {
        await openAccount({ accountNumber: '7901234567' } as never);
        await openAccount({ name: 'Popular ahorros', accountNumber: '7909999999' } as never);

        const journal = await db.uow
          .getRepository(Journal)
          .findOneByOrFail({ organizationId, code: 'BANCOS' });
        await db.uow.transaction((manager) =>
          // La MISMA instancia que se le pasó al servicio, en vez de entrar en su campo privado por
          // el nombre. El campo pasó a llamarse `posting` al introducirse `AccountingPostingPort`, y
          // el spec siguió buscando `journalEntriesService`: encontraba `undefined` y reventaba al
          // llamar al método. Alcanzar lo privado por su nombre se rompe con cada renombrado; usar
          // lo que ya está en el ámbito, no.
          entries.createWithManager(
              manager,
              {
                date: '2026-03-05',
                description: 'Depósito',
                journalId: journal.id,
                lines: [
                  {
                    accountId: account['bankDop'],
                    debit: 100_000,
                    credit: 0,
                    valuations: [{ ledgerId, debit: 100_000, credit: 0 }],
                  },
                  {
                    accountId: account['cash'],
                    debit: 0,
                    credit: 100_000,
                    valuations: [{ ledgerId, debit: 0, credit: 100_000 }],
                  },
                ],
              } as never,
              organizationId,
              { actorUserId: ACTOR, systemReason: 'test' },
            ),
        );

        const position = await treasury.cashPosition(organizationId, '2026-03-31');
        expect(position.accounts).toHaveLength(2);
        expect(position.total).toBe(100_000);
      }));

    /**
     * How many dollars are in the dollar account.
     *
     * The row stated the account's `currencyCode` beside a figure measured in the BOOKS' currency
     * and offered nothing else, so a screen rendering "currency + balance" — the obvious thing to
     * render — showed `USD 58,162.50` for an account holding 990 dollars. It is also the only
     * figure a treasurer can check against a bank statement.
     */
    it('states a foreign account’s balance in its own currency as well as the books’', () =>
      db.asTenant(organizationId, async () => {
        await db.admin.getRepository(ExchangeRate).save({
          fromCurrency: 'USD',
          toCurrency: 'DOP',
          rate: 58.75,
          date: new Date('2026-03-01T00:00:00.000Z'),
        });

        const from = await openAccount();
        const to = await treasury.createBankAccount(
          {
            name: 'Reservas USD',
            accountType: BankAccountType.SAVINGS,
            currencyCode: 'USD',
            glAccountId: account['bankUsd'],
          } as never,
          organizationId,
          ACTOR,
        );
        await treasury.createBankTransfer(
          {
            date: '2026-03-12',
            amount: 58_750,
            amountReceived: 990,
            fromBankAccountId: from.id,
            toBankAccountId: to.id,
            description: 'Compra de divisas',
          } as CreateBankTransferDto,
          organizationId,
          ACTOR,
        );

        const position = await treasury.cashPosition(organizationId, '2026-03-31');

        const dollars = position.accounts.find((row) => row.bankAccountId === to.id);
        expect(dollars?.currencyCode).toBe('USD');
        expect(dollars?.balanceInAccountCurrency).toBe(990);
        expect(dollars?.balanceInBaseCurrency).toBe(58_162.5);
        expect(dollars?.currencyBalanceUnavailable).toBeNull();

        // An account kept in the books' own currency needs no conversion, and saying the two figures
        // are the same number is more useful than leaving the column empty.
        const pesos = position.accounts.find((row) => row.bankAccountId === from.id);
        expect(pesos?.balanceInAccountCurrency).toBe(pesos?.balanceInBaseCurrency);
        expect(pesos?.currencyBalanceUnavailable).toBeNull();
      }));

    /**
     * A figure that cannot be stated honestly is stated as absent, with the reason.
     *
     * Entries posted before per-line currency existed carry no document amount, and there is
     * nothing in the ledger to derive one from. Dividing the ledger figure by today's rate would
     * produce a different "balance" every day.
     */
    it('says why a foreign balance is unavailable rather than inventing one', () =>
      db.asTenant(organizationId, async () => {
        const dollarAccount = await treasury.createBankAccount(
          {
            name: 'Reservas USD sin historial',
            accountType: BankAccountType.SAVINGS,
            currencyCode: 'USD',
            glAccountId: account['bankUsd'],
          } as never,
          organizationId,
          ACTOR,
        );
        // A bank account opened before ledger accounts were locked to their currency: its ledger
        // account takes lines in any currency, which is how a line like the one below got there.
        // New ones are locked (FIN-AC-03), and the posting refuses a peso line on a dollar account.
        await db.admin.query(`UPDATE accounts SET currency = NULL WHERE id = $1`, [account['bankUsd']]);

        const journal = await db.uow
          .getRepository(Journal)
          .findOneByOrFail({ organizationId, code: 'BANCOS' });
        await db.uow.transaction((manager) =>
          // La MISMA instancia que se le pasó al servicio, en vez de entrar en su campo privado por
          // el nombre. El campo pasó a llamarse `posting` al introducirse `AccountingPostingPort`, y
          // el spec siguió buscando `journalEntriesService`: encontraba `undefined` y reventaba al
          // llamar al método. Alcanzar lo privado por su nombre se rompe con cada renombrado; usar
          // lo que ya está en el ámbito, no.
          entries.createWithManager(
              manager,
              {
                date: '2026-03-05',
                description: 'Asiento sin moneda de documento',
                journalId: journal.id,
                lines: [
                  {
                    accountId: account['bankUsd'],
                    debit: 58_750,
                    credit: 0,
                    valuations: [{ ledgerId, debit: 58_750, credit: 0 }],
                  },
                  {
                    accountId: account['cash'],
                    debit: 0,
                    credit: 58_750,
                    valuations: [{ ledgerId, debit: 0, credit: 58_750 }],
                  },
                ],
              } as never,
              organizationId,
              { actorUserId: ACTOR, systemReason: 'test' },
            ),
        );

        const position = await treasury.cashPosition(organizationId, '2026-03-31');
        const row = position.accounts.find((entry) => entry.bankAccountId === dollarAccount.id);

        expect(row?.balanceInBaseCurrency).toBe(58_750);
        expect(row?.balanceInAccountCurrency).toBeNull();
        expect(row?.currencyBalanceUnavailable).toBe('NOT_RECORDED');
      }));
  });

  // ── opening balances ───────────────────────────────────────────────────────

  /**
   * `opening_balance` was written on create and read by nothing.
   *
   * Every figure the product shows is derived from the general ledger, so a balance that never
   * reached the ledger was invisible in all of them — and invisible *consistently*, because the
   * cash position and the balance sheet both read the same ledger and therefore agreed with each
   * other. A treasurer who typed 250,000 saw a cash position of zero and had nothing to tell them
   * why.
   */
  describe('opening balances', () => {
    it('posts the opening balance into the ledger and records the entry', () =>
      db.asTenant(organizationId, async () => {
        const opened = await treasury.createBankAccount(
          {
            name: `Apertura ${Date.now()}`,
            accountType: BankAccountType.CHECKING,
            currencyCode: 'DOP',
            glAccountId: account['bankDop'],
            openingBalance: 250_000,
            openingDate: '2026-03-01',
            openingBalanceAccountId: account['equity'],
          } as never,
          organizationId,
          ACTOR,
        );

        expect(opened.openingBalance).toBe(250_000);
        expect(opened.openingJournalEntryId).toBeTruthy();

        // The ledger, not the column, is what every report reads — so this is the assertion that
        // matters.
        expect(await signedBalance('bankDop')).toBe(250_000);
        expect(await signedBalance('equity')).toBe(-250_000);

        const position = await treasury.cashPosition(organizationId, '2026-03-31');
        expect(
          position.accounts.find((row) => row.bankAccountId === opened.id)?.balanceInBaseCurrency,
        ).toBe(250_000);

        // REC-01: the opening is the bank's own balance on that date — the account's initial
        // reconciliation — so its bank-side line is never an outstanding item.
        const [line] = await db.admin.query(
          `SELECT "is_reconciled" FROM "journal_entry_lines"
            WHERE "journal_entry_id" = $1 AND "account_id" = $2`,
          [opened.openingJournalEntryId, account['bankDop']],
        );
        expect(line.is_reconciled).toBe(true);
      }));

    it('refuses an opening balance with no counterpart account', () =>
      db.asTenant(organizationId, async () => {
        await expect(
          treasury.createBankAccount(
            {
              name: `Sin contrapartida ${Date.now()}`,
              accountType: BankAccountType.CHECKING,
              currencyCode: 'DOP',
              glAccountId: account['bankDop'],
              openingBalance: 250_000,
              openingDate: '2026-03-01',
            } as never,
            organizationId,
            ACTOR,
          ),
        ).rejects.toMatchObject({
          messageKey: 'treasury.opening_balance_must_name_counterpart_account',
        });

        // And nothing was created: the whole thing is one transaction.
        expect(
          await db.uow
            .getRepository(BankAccount)
            .countBy({ organizationId, name: 'Sin contrapartida' }),
        ).toBe(0);
      }));

    it('refuses an opening balance with no date', () =>
      db.asTenant(organizationId, async () => {
        await expect(
          treasury.createBankAccount(
            {
              name: `Sin fecha ${Date.now()}`,
              accountType: BankAccountType.CHECKING,
              currencyCode: 'DOP',
              glAccountId: account['bankDop'],
              openingBalance: 250_000,
              openingBalanceAccountId: account['equity'],
            } as never,
            organizationId,
            ACTOR,
          ),
        ).rejects.toMatchObject({ messageKey: 'treasury.opening_balance_must_state_date_which' });
      }));

    it('refuses a counterpart that is the bank’s own control account', () =>
      db.asTenant(organizationId, async () => {
        await expect(
          treasury.createBankAccount(
            {
              name: `Contra sí misma ${Date.now()}`,
              accountType: BankAccountType.CHECKING,
              currencyCode: 'DOP',
              glAccountId: account['bankDop'],
              openingBalance: 250_000,
              openingDate: '2026-03-01',
              openingBalanceAccountId: account['bankDop'],
            } as never,
            organizationId,
            ACTOR,
          ),
        ).rejects.toMatchObject({
          messageKey: 'treasury.opening_balance_counterpart_cannot_bank_own',
        });
      }));

    it('opens an account with no balance without posting anything', () =>
      db.asTenant(organizationId, async () => {
        const opened = await openAccount({ name: `Sin saldo ${Date.now()}` } as never);
        expect(opened.openingBalance).toBe(0);
        expect(opened.openingJournalEntryId).toBeNull();
      }));

    /** A foreign-currency opening balance keeps the amount the account actually held. */
    it('records a foreign opening balance in the account’s own currency', () =>
      db.asTenant(organizationId, async () => {
        await db.admin.getRepository(ExchangeRate).save({
          fromCurrency: 'USD',
          toCurrency: 'DOP',
          rate: 58.75,
          date: new Date('2026-03-01T00:00:00.000Z'),
        });

        const opened = await treasury.createBankAccount(
          {
            name: `Apertura USD ${Date.now()}`,
            accountType: BankAccountType.SAVINGS,
            currencyCode: 'USD',
            glAccountId: account['bankUsd'],
            openingBalance: 1_000,
            openingDate: '2026-03-01',
            openingBalanceAccountId: account['equity'],
          } as never,
          organizationId,
          ACTOR,
        );

        // 1,000 dollars, worth 58,750 pesos on the day.
        expect(await signedBalance('bankUsd')).toBe(58_750);

        const inDollars = await balances.foreignCurrencyBalancesAsOf({
          organizationId,
          ledgerId,
          asOf: '2026-03-31',
          currencyCode: 'USD',
        });
        expect(inDollars.get(account['bankUsd'])).toBe(1_000);

        const position = await treasury.cashPosition(organizationId, '2026-03-31');
        expect(
          position.accounts.find((row) => row.bankAccountId === opened.id)
            ?.balanceInAccountCurrency,
        ).toBe(1_000);
      }));
  });

  // ── transfers ──────────────────────────────────────────────────────────────

  describe('transfers', () => {
    const openPair = async () => {
      const from = await openAccount();
      const to = await treasury.createBankAccount(
        {
          name: 'Reservas USD',
          bankName: 'Banco de Reservas',
          accountNumber: '9600000001',
          accountType: BankAccountType.SAVINGS,
          currencyCode: 'USD',
          glAccountId: account['bankUsd'],
        } as never,
        organizationId,
        ACTOR,
      );
      return { from, to };
    };

    it('refuses a transfer to the same account', () =>
      db.asTenant(organizationId, async () => {
        const from = await openAccount();
        await expect(
          treasury.createBankTransfer(
            {
              date: '2026-03-10',
              amount: 1_000,
              fromBankAccountId: from.id,
              toBankAccountId: from.id,
              description: 'Círculo',
            } as CreateBankTransferDto,
            organizationId,
            ACTOR,
          ),
        ).rejects.toThrow();
      }));

    it('refuses an inactive account', () =>
      db.asTenant(organizationId, async () => {
        const { from, to } = await openPair();
        await treasury.updateBankAccount(to.id, { isActive: false } as never, organizationId);

        await expect(
          treasury.createBankTransfer(
            {
              date: '2026-03-10',
              amount: 1_000,
              fromBankAccountId: from.id,
              toBankAccountId: to.id,
              amountReceived: 17,
              description: 'A cuenta cerrada',
            } as CreateBankTransferDto,
            organizationId,
            ACTOR,
          ),
        ).rejects.toThrow();
      }));

    it('refuses a cross-currency transfer that does not say what arrived', () =>
      db.asTenant(organizationId, async () => {
        const { from, to } = await openPair();
        await expect(
          treasury.createBankTransfer(
            {
              date: '2026-03-10',
              amount: 58_750,
              fromBankAccountId: from.id,
              toBankAccountId: to.id,
              description: 'Sin monto recibido',
            } as CreateBankTransferDto,
            organizationId,
            ACTOR,
          ),
        ).rejects.toThrow();
      }));

    it('moves funds between two same-currency accounts and books the fee as an expense', () =>
      db.asTenant(organizationId, async () => {
        const from = await openAccount();
        const to = await treasury.createBankAccount(
          {
            name: 'Caja chica',
            accountType: BankAccountType.CASH,
            currencyCode: 'DOP',
            glAccountId: account['cash'],
          } as never,
          organizationId,
          ACTOR,
        );

        const transfer = await treasury.createBankTransfer(
          {
            date: '2026-03-10',
            amount: 10_000,
            fee: 150,
            fromBankAccountId: from.id,
            toBankAccountId: to.id,
            description: 'Reposición de caja',
          } as CreateBankTransferDto,
          organizationId,
          ACTOR,
        );

        // What left is 10,000; the bank kept 150, so 9,850 arrived.
        expect(transfer.amountReceived).toBe(9_850);
        expect(transfer.journalEntryId).toBeTruthy();

        expect(await signedBalance('bankDop')).toBe(-10_000);
        expect(await signedBalance('cash')).toBe(9_850);
        // The charge is a cost of banking, not an exchange difference.
        expect(await signedBalance('fees')).toBe(150);
        expect(await signedBalance('forex')).toBe(0);
      }));

    it('balances a cross-currency transfer on its exchange difference', () =>
      db.asTenant(organizationId, async () => {
        await db.admin.getRepository(ExchangeRate).save({
          fromCurrency: 'USD',
          toCurrency: 'DOP',
          rate: 58.75,
          date: new Date('2026-03-01T00:00:00.000Z'),
        });

        const { from, to } = await openPair();

        // 58,750 DOP leave; the bank applies its own rate and 990 USD arrive, worth 58,162.50 DOP
        // at the day's rate. The 587.50 difference is realised, not absorbed.
        const transfer = await treasury.createBankTransfer(
          {
            date: '2026-03-12',
            amount: 58_750,
            amountReceived: 990,
            fromBankAccountId: from.id,
            toBankAccountId: to.id,
            description: 'Compra de divisas',
          } as CreateBankTransferDto,
          organizationId,
          ACTOR,
        );

        expect(transfer.amountReceived).toBe(990);

        expect(await signedBalance('bankDop')).toBe(-58_750);
        expect(await signedBalance('bankUsd')).toBe(58_162.5);
        expect(await signedBalance('forex')).toBe(587.5);

        // And the entry it produced balances to the cent.
        const [totals] = await db.admin.query<
          { debit: string; credit: string }[]
        >(
          `SELECT COALESCE(SUM(debit), 0) AS debit, COALESCE(SUM(credit), 0) AS credit
             FROM "journal_entry_lines" WHERE "journal_entry_id" = $1`,
          [transfer.journalEntryId],
        );
        expect(Math.round(Number(totals.debit) * 100)).toBe(
          Math.round(Number(totals.credit) * 100),
        );
      }));

    /**
     * A cross-currency transfer keeps BOTH original amounts.
     *
     * The entry-level `currencyCode`/`exchangeRate` pair converts every line at one rate, which
     * cannot describe this entry: its two bank lines are in different currencies by construction.
     * So the transfer stored no document-currency amount at all, and
     * `foreignCurrencyBalancesAsOf` — which the period-end revaluation restates at the closing
     * rate — never saw a single transfer. Whatever a tenant moved into its dollar account was
     * simply outside the exposure being revalued.
     */
    it('records what each side of a cross-currency transfer was in its own currency', () =>
      db.asTenant(organizationId, async () => {
        await db.admin.getRepository(ExchangeRate).save({
          fromCurrency: 'USD',
          toCurrency: 'DOP',
          rate: 58.75,
          date: new Date('2026-03-01T00:00:00.000Z'),
        });

        const { from, to } = await openPair();
        const transfer = await treasury.createBankTransfer(
          {
            date: '2026-03-12',
            amount: 58_750,
            amountReceived: 990,
            fromBankAccountId: from.id,
            toBankAccountId: to.id,
            description: 'Compra de divisas',
          } as CreateBankTransferDto,
          organizationId,
          ACTOR,
        );

        const lines = await db.admin.query<
          {
            account_id: string;
            currency_code: string | null;
            foreign_currency_debit: string | null;
            foreign_currency_credit: string | null;
          }[]
        >(
          `SELECT account_id, currency_code, foreign_currency_debit, foreign_currency_credit
             FROM "journal_entry_lines" WHERE "journal_entry_id" = $1`,
          [transfer.journalEntryId],
        );

        // The dollar side says 990 dollars arrived, not 58,162.50 pesos.
        const usdLine = lines.find((line) => line.account_id === account['bankUsd']);
        expect(usdLine?.currency_code).toBe('USD');
        expect(Number(usdLine?.foreign_currency_debit)).toBe(990);

        // The peso side is the ledger's own currency, so it carries no separate document amount.
        const dopLine = lines.find((line) => line.account_id === account['bankDop']);
        expect(dopLine?.currency_code).toBeNull();

        // And the figure the period-end revaluation reads now sees the transfer.
        const inDollars = await balances.foreignCurrencyBalancesAsOf({
          organizationId,
          ledgerId,
          asOf: '2026-03-31',
          currencyCode: 'USD',
        });
        expect(inDollars.get(account['bankUsd'])).toBe(990);
      }));

    /**
     * The position of a dollar account at a date is what it held THAT day.
     *
     * The balance in the document currency was read with a condition written `a OR b` and joined to
     * the rest with AND, without parentheses. Every line that states a currency has both foreign
     * amounts (one of them zero), so the second half of that OR was true on its own and every other
     * condition — the date, the status, the ledger, the account, the company — stopped applying: a
     * position at the fifth of the month included the transfer of the twelfth, and a reconciliation
     * proved a statement against money that had not arrived yet.
     */
    it('states a dollar account at a past date without what was posted after it', () =>
      db.asTenant(organizationId, async () => {
        await db.admin.getRepository(ExchangeRate).save({
          fromCurrency: 'USD',
          toCurrency: 'DOP',
          rate: 58.75,
          date: new Date('2026-03-01T00:00:00.000Z'),
        });
        const from = await openAccount();
        const to = await treasury.createBankAccount(
          {
            name: `Dólares ${Date.now()}`,
            accountType: BankAccountType.SAVINGS,
            currencyCode: 'USD',
            glAccountId: account['bankUsd'],
            openingBalance: 1_000,
            openingDate: '2026-03-01',
            openingBalanceAccountId: account['equity'],
          } as never,
          organizationId,
          ACTOR,
        );
        await treasury.createBankTransfer(
          {
            date: '2026-03-12',
            amount: 58_750,
            amountReceived: 990,
            fromBankAccountId: from.id,
            toBankAccountId: to.id,
            description: 'Compra de divisas',
          } as CreateBankTransferDto,
          organizationId,
          ACTOR,
        );

        const heldOn = async (date: string) =>
          (await treasury.cashPosition(organizationId, date)).accounts.find((row) => row.bankAccountId === to.id)?.balanceInAccountCurrency;
        expect(await heldOn('2026-03-05')).toBe(1_000);
        expect(await heldOn('2026-03-12')).toBe(1_990);

        const scope = { organizationId, ledgerId, asOf: '2026-03-31', currencyCode: 'USD' };
        const otherAccounts = await balances.foreignCurrencyBalancesAsOf({ ...scope, accountIds: [account['bankDop']] });
        expect(otherAccounts.size).toBe(0);
        const otherCompany = await balances.foreignCurrencyBalancesAsOf({ ...scope, organizationId: '00000000-0000-4000-8000-000000000000' });
        expect(otherCompany.size).toBe(0);
      }));

    it('lists only the calling tenant\'s transfers', () =>
      db.asTenant(organizationId, async () => {
        const from = await openAccount();
        const to = await treasury.createBankAccount(
          {
            name: 'Caja chica',
            accountType: BankAccountType.CASH,
            currencyCode: 'DOP',
            glAccountId: account['cash'],
          } as never,
          organizationId,
          ACTOR,
        );
        await treasury.createBankTransfer(
          {
            date: '2026-03-10',
            amount: 5_000,
            fromBankAccountId: from.id,
            toBankAccountId: to.id,
            description: 'Reposición',
          } as CreateBankTransferDto,
          organizationId,
          ACTOR,
        );

        const other = await db.admin.getRepository(Organization).save(
          db.uow.getRepository(Organization).create({
            legalName: `TR other ${Date.now()}`,
            timezone: 'America/Santo_Domingo',
          }),
        );

        const mine = await treasury.findAllTransfers(organizationId);
        expect(mine.rows).toHaveLength(1);
        expect(mine.total).toBe(1);

        const theirs = await treasury.findAllTransfers(other.id);
        expect(theirs.rows).toHaveLength(0);
        expect(theirs.total).toBe(0);

        await db.admin.getRepository(Organization).delete({ id: other.id });
      }));

    /**
     * The route returned every transfer the tenant had ever made, in one array.
     *
     * A treasury that moves funds daily crosses ten thousand rows in a few years, and the response
     * — and the memory to assemble it — grew without limit.
     */
    it('returns a page, and says how many rows there are behind it', () =>
      db.asTenant(organizationId, async () => {
        const from = await openAccount();
        const to = await treasury.createBankAccount(
          {
            name: `Destino ${Date.now()}`,
            accountType: BankAccountType.CASH,
            currencyCode: 'DOP',
            glAccountId: account['cash'],
          } as never,
          organizationId,
          ACTOR,
        );

        for (let index = 0; index < 3; index += 1) {
          await treasury.createBankTransfer(
            {
              date: `2026-03-2${index + 1}`,
              amount: 100 + index,
              fromBankAccountId: from.id,
              toBankAccountId: to.id,
              description: `Traspaso ${index}`,
            } as CreateBankTransferDto,
            organizationId,
            ACTOR,
          );
        }

        const firstPage = await treasury.findAllTransfers(organizationId, { pageSize: 2 });
        expect(firstPage.rows).toHaveLength(2);
        expect(firstPage.total).toBeGreaterThanOrEqual(3);
        expect(firstPage.hasMore).toBe(true);
        // Newest first, so the page opens on the latest transfer.
        expect(firstPage.rows[0].date).toBe('2026-03-23');

        const secondPage = await treasury.findAllTransfers(organizationId, {
          page: 2,
          pageSize: 2,
        });
        expect(secondPage.page).toBe(2);
        expect(secondPage.rows.map((row) => row.id)).not.toEqual(
          firstPage.rows.map((row) => row.id),
        );
      }));
  });

  // ── bank catalogue ─────────────────────────────────────────────────────────

  /**
   * «Bancos» was a list deduced from the names typed into bank accounts, with no table behind it.
   * The institution is a catalogue entry now, referenced by the accounts held there.
   */
  describe('bank catalogue', () => {
    const banks = () => new BanksService(db.uow.getRepository(Bank), db.uow.getRepository(BankAccount));

    it('links an account to its catalogue bank and copies its name and BIC', () =>
      db.asTenant(organizationId, async () => {
        const bank = await banks().create({ name: 'Banco Popular Dominicano', swiftBic: 'bpdodosx' }, organizationId);
        expect(bank.swiftBic).toBe('BPDODOSX');

        const saved = await openAccount({ bankId: bank.id, bankName: undefined } as never);

        expect(saved.bankId).toBe(bank.id);
        expect(saved.bankName).toBe('Banco Popular Dominicano');
        expect(saved.swiftBic).toBe('BPDODOSX');
      }));

    it('carries a renamed bank onto the accounts held there', () =>
      db.asTenant(organizationId, async () => {
        const bank = await banks().create({ name: 'Popular' }, organizationId);
        const saved = await openAccount({ bankId: bank.id } as never);

        await banks().update(bank.id, { name: 'Banco Popular Dominicano', swiftBic: 'BPDODOSX' }, organizationId);

        const reread = await treasury.findBankAccount(saved.id, organizationId);
        expect(reread.bankName).toBe('Banco Popular Dominicano');
        expect(reread.swiftBic).toBe('BPDODOSX');
      }));

    it('refuses the same institution twice, whatever the case', () =>
      db.asTenant(organizationId, async () => {
        await banks().create({ name: 'Banreservas' }, organizationId);
        await expect(banks().create({ name: 'BANRESERVAS' }, organizationId)).rejects.toMatchObject({
          messageKey: 'treasury.bank_name_taken',
        });
      }));

    it('will not delete a bank an account still points at', () =>
      db.asTenant(organizationId, async () => {
        const bank = await banks().create({ name: 'Scotiabank' }, organizationId);
        await openAccount({ bankId: bank.id } as never);

        await expect(banks().remove(bank.id, organizationId)).rejects.toMatchObject({
          messageKey: 'treasury.bank_in_use',
        });

        const listed = await banks().findAll(organizationId);
        expect(listed.find((row) => row.id === bank.id)?.accountCount).toBe(1);
      }));

    it('refuses to open an account at an inactive bank', () =>
      db.asTenant(organizationId, async () => {
        const bank = await banks().create({ name: 'Banco Cerrado' }, organizationId);
        await banks().update(bank.id, { isActive: false }, organizationId);

        await expect(openAccount({ bankId: bank.id } as never)).rejects.toMatchObject({
          messageKey: 'treasury.bank_inactive',
        });
      }));
  });
});
