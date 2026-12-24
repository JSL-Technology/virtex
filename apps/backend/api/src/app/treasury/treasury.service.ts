import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { BankTransfer } from './entities/bank-transfer.entity';
import { BanksService } from './banks.service';
import { BankAccount } from './entities/bank-account.entity';
import { CreateBankTransferDto } from './dto/create-bank-transfer.dto';
import {
  CreateBankAccountDto,
  UpdateBankAccountDto,
} from './dto/bank-account.dto';
import { Journal } from '../journal-entries/entities/journal.entity';
import { Ledger } from '../accounting/entities/ledger.entity';
import { Account } from '../chart-of-accounts/entities/account.entity';
import { OrganizationSettings } from '../organizations/entities/organization-settings.entity';
import { AccountRole } from '../chart-of-accounts/enums/account-enums';
import { AccountingPostingPort, JournalEntryType } from '../journal-entries/accounting-posting.port';
import {
  CreateJournalEntryDto,
  CreateJournalEntryLineDto,
} from '../journal-entries/dto/create-journal-entry.dto';
import {
  BadRequestError,
  NotFoundError,
} from '../i18n/localized.exception';
import {
  AccountBalancesService,
  SignedBalances,
  toIsoDate,
} from '../chart-of-accounts/account-balances.service';
import { convert, roundAmount, sumAmounts, toCents } from '../common/money';
import { ExchangeRates } from '../contracts/exchange-rates/exchange-rates.contract';
import { FiscalCalendarService } from '../accounting/fiscal-calendar.service';
import { Page, resolvePaging, toPage } from '../common/pagination';
import { LedgerNarrativeService } from '../journal-entries/ledger-narrative.service';
import { I18nService } from '../i18n/i18n.service';
import { SYSTEM_JOURNALS } from '../contracts/ledger-posting/system-journals';
import { described } from '../contracts/ledger-posting/ledger-text';

export interface CashPositionRow {
  bankAccountId: string;
  name: string;
  bankName: string | null;
  /** Masked: only the last four digits leave the server. */
  accountNumberMasked: string | null;
  currencyCode: string;
  glAccountId: string;
  /** Balance of the control account, in the books' currency. */
  balanceInBaseCurrency: number;
  /**
   * The same balance in `currencyCode` — how many dollars are in the dollar account.
   *
   * The row used to state the account's currency beside a figure measured in the **books'**
   * currency, and offered nothing else: a screen rendering "currencyCode + balance", which is the
   * obvious thing to render, showed `USD 3,540,000` for an account holding 60,000 dollars. It is
   * also the only figure a treasurer can check against a bank statement.
   *
   * `null` when it cannot be stated honestly rather than a number that is not one — see
   * `currencyBalanceUnavailable`.
   */
  balanceInAccountCurrency: number | null;
  /**
   * Why `balanceInAccountCurrency` is null, when it is.
   *
   * `NOT_RECORDED`: postings to this control account carry no document-currency amount. Entries
   * made before per-line currency existed are in this state permanently — there is nothing in the
   * ledger to derive the figure from, and inventing one by dividing by today's rate would be a
   * different number every day.
   */
  currencyBalanceUnavailable: 'NOT_RECORDED' | null;
}

export interface CashPosition {
  asOfDate: string;
  baseCurrency: string;
  accounts: CashPositionRow[];
  total: number;
}

/** `1234567890` → `••••7890`. Enough to recognise the account, not enough to use it. */
function maskAccountNumber(accountNumber: string | null): string | null {
  if (!accountNumber) return null;
  const digits = accountNumber.replace(/\s+/g, '');
  if (digits.length <= 4) return '••••';
  return `••••${digits.slice(-4)}`;
}

/**
 * Treasury: the tenant's own accounts, and movements between them.
 *
 * ## What this module was
 *
 * One endpoint, `POST /treasury/bank-transfers`, taking two **chart-of-accounts** ids and an
 * amount. There was no bank account entity at all — no bank, no account number, no currency of its
 * own, no opening balance — so there was nothing to hold a cash position, nothing for a bank
 * statement to belong to, and no way to distinguish a USD account from a DOP one when both post to
 * the same control account. The route also carried no permission, so any authenticated member of
 * the tenant could move money between ledger accounts and generate the entry for it.
 *
 * It would not have run either: `transfer.date.toISOString()` was called on a value that arrives
 * from the DTO as a `YYYY-MM-DD` string, which has no such method.
 */
@Injectable()
export class TreasuryService {
  private readonly logger = new Logger(TreasuryService.name);

  constructor(
    @InjectRepository(BankAccount)
    private readonly bankAccountRepository: Repository<BankAccount>,
    private readonly posting: AccountingPostingPort,
    private readonly balances: AccountBalancesService,
    private readonly exchangeRates: ExchangeRates,
    private readonly calendar: FiscalCalendarService,
    private readonly dataSource: DataSource,
    private readonly bankCatalogue: BanksService,
    /** Narratives in the tenant's books language; see `LedgerNarrativeService`. */
    private readonly narrative: LedgerNarrativeService = new LedgerNarrativeService(
      new I18nService(),
    ),
  ) {}

  // ───────────────────────────────────────────────────────────────────────────
  // Bank accounts
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Open a bank account, and post whatever it already held.
   *
   * The opening balance used to be stored and read by nothing: the cash position, the balance
   * sheet and every other figure come from the general ledger, so a balance that never reached the
   * ledger was invisible in all of them — and invisible consistently, since the reports agreed with
   * each other. It is now an entry like any other, and the account records which one.
   */
  async createBankAccount(
    dto: CreateBankAccountDto,
    organizationId: string,
    actorUserId: string,
  ): Promise<BankAccount> {
    return this.dataSource.transaction(async (manager) => {
      const glAccount = await manager.findOneBy(Account, {
        id: dto.glAccountId,
        organizationId,
      });
      if (!glAccount) {
        throw new BadRequestError('treasury.ledger_account_given_does_not_exist');
      }
      if (!glAccount.isPostable) {
        throw new BadRequestError('treasury.ledger_account_given_summary_account_cannot');
      }
      // A bank account's control account holds money: an asset, and not one a sub-ledger owns
      // (receivables, inventory, tax). The form offered prepaid expenses, fixed assets and
      // intangibles as if they were bank accounts (QA A-06).
      const MONEY_ROLES = new Set(['CASH', 'BANK']);
      const role = (glAccount as { systemRole?: string | null }).systemRole ?? null;
      if (glAccount.type !== 'ASSET' || (role !== null && !MONEY_ROLES.has(role))) {
        throw new BadRequestError('treasury.ledger_account_not_money_account');
      }
      await this.claimLedgerAccount(manager, organizationId, glAccount, dto.currencyCode.toUpperCase());

      const openingBalance = roundAmount(dto.openingBalance ?? 0);
      const opening = await this.validateOpeningBalance(
        manager,
        organizationId,
        openingBalance,
        dto,
      );

      const bank = await this.bankCatalogue.resolveForAccount(manager, dto.bankId, organizationId);

      const account = await manager.save(
        manager.create(BankAccount, {
          organizationId,
          name: dto.name,
          // A catalogue bank names the institution; free text remains for a bank not catalogued.
          bankId: bank?.id ?? null,
          bankName: bank?.name ?? dto.bankName ?? null,
          accountNumber: dto.accountNumber ?? null,
          iban: dto.iban ?? null,
          swiftBic: dto.swiftBic ?? bank?.swiftBic ?? null,
          accountType: dto.accountType,
          currencyCode: dto.currencyCode.toUpperCase(),
          glAccountId: dto.glAccountId,
          openingBalance,
          openingDate: opening?.date ?? dto.openingDate ?? null,
          openingJournalEntryId: null,
          notes: dto.notes ?? null,
          isActive: true,
        }),
      );

      if (!opening) return account;

      const entry = await this.postOpeningBalance(
        manager,
        organizationId,
        account,
        opening,
        actorUserId,
      );
      account.openingJournalEntryId = entry.id;
      return manager.save(account);
    });
  }

  /**
   * A bank account's ledger account is money, in the bank's currency (FIN-AC-03).
   *
   * It is marked as a monetary item — its foreign-currency balance is restated at each period end —
   * and given the bank's currency, so every line on it is in that currency: a dollar bank account's
   * ledger account takes dollars only, a peso one pesos only (`JournalEntriesService` refuses the
   * rest). Refused, with the reason, when the account already has another currency, belongs to a
   * bank account in another currency, or holds lines in one: one ledger account mixing currencies
   * cannot be reconciled against either bank, nor restated as either.
   */
  private async claimLedgerAccount(manager: EntityManager, organizationId: string, glAccount: Account, currency: string): Promise<void> {
    if (glAccount.currency && glAccount.currency.toUpperCase() !== currency) {
      throw new BadRequestError('treasury.ledger_account_currency_differs', {
        code: glAccount.code,
        accountCurrency: glAccount.currency.toUpperCase(),
        currency,
      });
    }
    const [other] = await manager.query(
      `SELECT upper(currency_code) AS currency FROM bank_accounts
        WHERE organization_id = $1 AND gl_account_id = $2 AND upper(currency_code) <> $3 LIMIT 1`,
      [organizationId, glAccount.id, currency],
    );
    if (other) {
      throw new BadRequestError('treasury.ledger_account_shared_across_currencies', { code: glAccount.code, currency: other.currency });
    }
    if (!glAccount.currency) {
      const [mixed] = await manager.query(
        `SELECT 1 FROM journal_entry_lines l
          WHERE l.account_id = $1
            AND upper(coalesce(l.currency_code,
                  (SELECT s.base_currency FROM organization_settings s WHERE s.organization_id = $2))) <> $3
          LIMIT 1`,
        [glAccount.id, organizationId, currency],
      );
      if (mixed) {
        throw new BadRequestError('treasury.ledger_account_holds_other_currencies', { code: glAccount.code, currency });
      }
    }
    // An account that takes another account's restatement for inflation is that account's
    // restatement — non-monetary by definition — and cannot become a bank's money.
    const [restates] = await manager.query(
      `SELECT code FROM accounts WHERE organization_id = $1 AND inflation_adjustment_account_id = $2 LIMIT 1`,
      [organizationId, glAccount.id],
    );
    if (restates) {
      throw new BadRequestError('treasury.ledger_account_takes_restatement', { code: glAccount.code, other: restates.code });
    }
    if (
      glAccount.currency !== currency ||
      glAccount.fxTreatment !== 'REVALUED' ||
      glAccount.isInflationAdjustable ||
      glAccount.inflationAdjustmentAccountId
    ) {
      // Money is never restated for inflation either (IAS 29.12): marked monetary, the account stops
      // being restated — the database refuses a restated monetary account
      // (`CHK_accounts_inflation_restatement_non_monetary`) — and passes no restatement on.
      await manager.update(
        Account,
        { id: glAccount.id, organizationId },
        { currency, fxTreatment: 'REVALUED', isInflationAdjustable: false, inflationAdjustmentAccountId: null },
      );
      glAccount.currency = currency;
      glAccount.fxTreatment = 'REVALUED';
      glAccount.isInflationAdjustable = false;
      glAccount.inflationAdjustmentAccountId = null;
    }
  }

  /**
   * What an opening balance needs before it can be posted, or null when there is nothing to post.
   *
   * The counterpart account is required rather than defaulted. Posting an opening balance to
   * retained earnings because nobody named an account misstates retained earnings, and which
   * account it belongs in — opening-balance equity, a suspense account, the capital account — is
   * the accountant's decision, not this service's.
   */
  private async validateOpeningBalance(
    manager: EntityManager,
    organizationId: string,
    openingBalance: number,
    dto: CreateBankAccountDto,
  ): Promise<{ amount: number; date: string; counterpartAccountId: string } | null> {
    if (toCents(openingBalance) === 0) return null;

    if (!dto.openingBalanceAccountId) {
      throw new BadRequestError('treasury.opening_balance_must_name_counterpart_account');
    }
    if (!dto.openingDate) {
      throw new BadRequestError('treasury.opening_balance_must_state_date_which');
    }

    const counterpart = await manager.findOneBy(Account, {
      id: dto.openingBalanceAccountId,
      organizationId,
    });
    if (!counterpart) {
      throw new BadRequestError('treasury.counterpart_account_does_not_exist_organisation');
    }
    if (!counterpart.isPostable) {
      throw new BadRequestError('treasury.ledger_account_given_summary_account_cannot');
    }
    if (counterpart.id === dto.glAccountId) {
      throw new BadRequestError('treasury.opening_balance_counterpart_cannot_bank_own');
    }

    return {
      amount: openingBalance,
      date: toIsoDate(dto.openingDate),
      counterpartAccountId: counterpart.id,
    };
  }

  /** The opening entry: cash in, equity out, in the books' currency and in the account's own. */
  private async postOpeningBalance(
    manager: EntityManager,
    organizationId: string,
    account: BankAccount,
    opening: { amount: number; date: string; counterpartAccountId: string },
    actorUserId: string,
  ) {
    const ledger = await manager.findOneBy(Ledger, { organizationId, isDefault: true });
    if (!ledger) {
      throw new BadRequestError('treasury.no_default_ledger_has_configured_organization');
    }

    const journal = await manager.findOneBy(Journal, { organizationId, code: SYSTEM_JOURNALS.banks.code });
    if (!journal) {
      throw new BadRequestError('treasury.banks_journal_bancos_not_found');
    }

    const rate = await this.exchangeRates.rateFor(
      account.currencyCode,
      ledger.currency,
      opening.date,
      manager,
    );
    const inLedgerCurrency = convert(opening.amount, rate);
    const foreign =
      account.currencyCode === ledger.currency
        ? {}
        : {
            currencyCode: account.currencyCode,
            exchangeRate: rate,
          };

    const words = await this.narrative.describeAll(manager, organizationId, {
      opening: { key: 'ledger.treasury.opening_balance', params: { account: account.name } },
      counterpart: {
        key: 'ledger.treasury.opening_counterpart',
        params: { account: account.name },
      },
    });

    return this.posting.createWithManager(
      manager,
      {
        date: opening.date,
        ...described(words.opening),
        journalId: journal.id,
        lines: [
          {
            accountId: account.glAccountId,
            debit: inLedgerCurrency,
            credit: 0,
            ...described(words.opening),
            valuations: [{ ledgerId: ledger.id, debit: inLedgerCurrency, credit: 0 }],
            ...foreign,
            ...(account.currencyCode === ledger.currency
              ? {}
              : { foreignCurrencyDebit: opening.amount, foreignCurrencyCredit: 0 }),
          },
          {
            accountId: opening.counterpartAccountId,
            debit: 0,
            credit: inLedgerCurrency,
            ...described(words.counterpart),
            valuations: [{ ledgerId: ledger.id, debit: 0, credit: inLedgerCurrency }],
          },
        ],
      } as CreateJournalEntryDto,
      organizationId,
      {
        actorUserId,
        systemReason: 'bank-account-opening-balance',
        source: { type: 'BANK_ACCOUNT', id: account.id },
        entryType: JournalEntryType.OPENING_BALANCE,
        // The opening balance IS the bank's balance on that date — it is typed from the bank's own
        // figure — so its bank-side line is reconciled as it is posted: the account's initial
        // reconciliation. Left open, it sat in every reconciliation as an item "in the books but not
        // on the statement" for the whole opening amount, and no statement could ever close
        // (audit 2026-10-31, REC-01).
        reconciledAccountIds: [account.glAccountId],
      },
    );
  }

  findAllBankAccounts(organizationId: string): Promise<BankAccount[]> {
    return this.bankAccountRepository.find({
      where: { organizationId },
      relations: ['glAccount'],
      order: { name: 'ASC' },
    });
  }

  async findBankAccount(id: string, organizationId: string): Promise<BankAccount> {
    const account = await this.bankAccountRepository.findOne({
      where: { id, organizationId },
      relations: ['glAccount'],
    });
    if (!account) throw new NotFoundError('treasury.bank_account_does_not_exist_does');
    return account;
  }

  async updateBankAccount(
    id: string,
    dto: UpdateBankAccountDto,
    organizationId: string,
  ): Promise<BankAccount> {
    const account = await this.findBankAccount(id, organizationId);

    // Field by field. Neither the currency nor the control account is assignable, whatever the
    // body contains: movements already posted were measured against both.
    if (dto.name !== undefined) account.name = dto.name;
    if (dto.bankName !== undefined) account.bankName = dto.bankName;
    const bank = await this.bankCatalogue.resolveForAccount(this.dataSource.manager, dto.bankId, organizationId);
    if (bank !== undefined) {
      account.bankId = bank?.id ?? null;
      if (bank) {
        account.bankName = bank.name;
        if (dto.swiftBic === undefined) account.swiftBic = bank.swiftBic;
      }
    }
    if (dto.accountNumber !== undefined) account.accountNumber = dto.accountNumber;
    if (dto.iban !== undefined) account.iban = dto.iban;
    if (dto.swiftBic !== undefined) account.swiftBic = dto.swiftBic;
    if (dto.accountType !== undefined) account.accountType = dto.accountType;
    if (dto.isActive !== undefined) account.isActive = dto.isActive;
    if (dto.notes !== undefined) account.notes = dto.notes;

    return this.bankAccountRepository.save(account);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Cash position
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * What is in the bank right now, by account.
   *
   * The first report of its kind in the product: there was no cash position, no cash forecast and
   * no way to answer "how much do we have" other than opening the balance sheet, which grouped
   * every current asset together and had its own problems.
   */
  async cashPosition(
    organizationId: string,
    asOf?: Date | string,
  ): Promise<CashPosition> {
    // `new Date()` was the default, read back in UTC. The containers run in UTC and every market
    // this product sells into is behind it, so after 20:00 in Santo Domingo the treasurer's "cash
    // today" was dated **tomorrow** — and on the last evening of a month, it belonged to the next
    // period.
    const asOfDate = asOf ? toIsoDate(asOf) : await this.calendar.today(organizationId);

    const [accounts, settings, ledger] = await Promise.all([
      this.bankAccountRepository.find({
        where: { organizationId, isActive: true },
        order: { name: 'ASC' },
      }),
      this.dataSource.manager.findOneBy(OrganizationSettings, { organizationId }),
      this.dataSource.manager.findOneBy(Ledger, { organizationId, isDefault: true }),
    ]);

    if (!ledger) {
      throw new BadRequestError(
        'treasury.no_default_ledger_has_configured_organization',
      );
    }

    const balances = accounts.length
      ? await this.balances.balancesAsOf({
          organizationId,
          ledgerId: ledger.id,
          accountIds: [...new Set(accounts.map((account) => account.glAccountId))],
          asOf: asOfDate,
        })
      : new Map<string, number>();

    const baseCurrency = settings?.baseCurrency ?? ledger.currency;

    // One query per foreign currency in play, not one per bank account: several accounts in the
    // same currency share a result, and an all-domestic tenant makes none at all.
    const foreignCurrencies = [
      ...new Set(
        accounts
          .map((account) => account.currencyCode)
          .filter((currencyCode) => currencyCode !== baseCurrency),
      ),
    ];
    const byCurrency = new Map<string, SignedBalances>();
    await Promise.all(
      foreignCurrencies.map(async (currencyCode) => {
        byCurrency.set(
          currencyCode,
          await this.balances.foreignCurrencyBalancesAsOf({
            organizationId,
            ledgerId: ledger.id,
            accountIds: [...new Set(accounts.map((account) => account.glAccountId))],
            asOf: asOfDate,
            currencyCode,
          }),
        );
      }),
    );

    const rows: CashPositionRow[] = accounts.map((account) => {
      const balanceInBaseCurrency = balances.get(account.glAccountId) ?? 0;

      // An account kept in the books' own currency needs no conversion: the two figures are the
      // same number, and saying so is more useful than leaving the column empty.
      if (account.currencyCode === baseCurrency) {
        return {
          bankAccountId: account.id,
          name: account.name,
          bankName: account.bankName,
          accountNumberMasked: maskAccountNumber(account.accountNumber),
          currencyCode: account.currencyCode,
          glAccountId: account.glAccountId,
          balanceInBaseCurrency,
          balanceInAccountCurrency: balanceInBaseCurrency,
          currencyBalanceUnavailable: null,
        };
      }

      const inCurrency = byCurrency.get(account.currencyCode)?.get(account.glAccountId);
      return {
        bankAccountId: account.id,
        name: account.name,
        bankName: account.bankName,
        accountNumberMasked: maskAccountNumber(account.accountNumber),
        currencyCode: account.currencyCode,
        glAccountId: account.glAccountId,
        balanceInBaseCurrency,
        balanceInAccountCurrency: inCurrency ?? null,
        currencyBalanceUnavailable: inCurrency === undefined ? 'NOT_RECORDED' : null,
      };
    });

    // Several bank accounts may share one control account, so the total counts each control
    // account's balance once rather than once per account pointing at it.
    const countedGlAccounts = new Set<string>();
    const total = sumAmounts(
      rows
        .filter((row) => {
          if (countedGlAccounts.has(row.glAccountId)) return false;
          countedGlAccounts.add(row.glAccountId);
          return true;
        })
        .map((row) => row.balanceInBaseCurrency),
    );

    return {
      asOfDate,
      baseCurrency,
      accounts: rows,
      total,
    };
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Transfers
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Move funds between two of the tenant's accounts.
   *
   * Handles the cross-currency case the old endpoint could not express at all: the caller states
   * what the destination received, the difference against what left the source is the realised
   * exchange effect, and a bank charge is booked as an expense rather than silently absorbed.
   */
  async createBankTransfer(
    dto: CreateBankTransferDto,
    organizationId: string,
    actorUserId: string,
  ): Promise<BankTransfer> {
    return this.dataSource.transaction(async (manager) => {
      if (dto.fromBankAccountId === dto.toBankAccountId) {
        throw new BadRequestError('treasury.source_destination_accounts_cannot_same');
      }

      const [from, to] = await Promise.all([
        this.loadBankAccount(manager, dto.fromBankAccountId, organizationId),
        this.loadBankAccount(manager, dto.toBankAccountId, organizationId),
      ]);

      const ledger = await manager.findOneBy(Ledger, { organizationId, isDefault: true });
      if (!ledger) {
        throw new BadRequestError(
          'treasury.no_default_ledger_has_configured_organization',
        );
      }

      const bankJournal = await manager.findOneBy(Journal, {
        organizationId,
        code: SYSTEM_JOURNALS.banks.code,
      });
      if (!bankJournal) {
        throw new BadRequestError('treasury.banks_journal_bancos_not_found');
      }

      const sameCurrency = from.currencyCode === to.currencyCode;
      const amountReceived = sameCurrency
        ? roundAmount(dto.amount - (dto.fee ?? 0))
        : dto.amountReceived;

      if (!sameCurrency && amountReceived === undefined) {
        throw new BadRequestError('treasury.transfer_between_accounts_different_currencies_must');
      }

      const fee = roundAmount(dto.fee ?? 0);
      const transfer = await manager.save(
        manager.create(BankTransfer, {
          organizationId,
          date: toIsoDate(dto.date) as unknown as Date,
          amount: dto.amount,
          amountReceived: amountReceived ?? dto.amount,
          fee,
          fromBankAccountId: from.id,
          toBankAccountId: to.id,
          description: dto.description,
          reference: dto.reference ?? null,
          createdByUserId: actorUserId,
        }),
      );

      const lines: CreateJournalEntryLineDto[] = [];
      /**
       * One line, in ledger currency, optionally carrying what the document said.
       *
       * `inCurrency` is how a cross-currency transfer keeps both original amounts. The entry-level
       * `currencyCode`/`exchangeRate` pair converts every line at ONE rate and so cannot express
       * this entry at all: its two bank lines are in different currencies by construction. Without
       * the per-line fields the dollar amount was simply lost, and
       * `AccountBalancesService.foreignCurrencyBalancesAsOf` — which the period-end revaluation
       * restates at the closing rate — never saw a transfer.
       */
      const push = (
        accountId: string,
        debit: number,
        credit: number,
        description: string,
        inCurrency?: { currencyCode: string; debit: number; credit: number; rate: number },
      ) => {
        if (toCents(debit) === 0 && toCents(credit) === 0) return;
        lines.push({
          accountId,
          debit,
          credit,
          description,
          valuations: [{ ledgerId: ledger.id, debit, credit }],
          ...(inCurrency && inCurrency.currencyCode !== ledger.currency
            ? {
                currencyCode: inCurrency.currencyCode,
                foreignCurrencyDebit: inCurrency.debit,
                foreignCurrencyCredit: inCurrency.credit,
                exchangeRate: inCurrency.rate,
              }
            : {}),
        });
      };

      // Both sides are converted into the books' currency at each account's own rate, so a
      // cross-currency transfer balances on its difference rather than by coincidence.
      const [sourceRate, destinationRate] = await Promise.all([
        this.exchangeRates.rateFor(from.currencyCode, ledger.currency, dto.date, manager),
        this.exchangeRates.rateFor(to.currencyCode, ledger.currency, dto.date, manager),
      ]);

      const leftSource = convert(dto.amount, sourceRate);
      const arrivedDestination = convert(amountReceived ?? dto.amount, destinationRate);
      const feeBase = convert(fee, sourceRate);

      const received = roundAmount(amountReceived ?? dto.amount);
      push(to.glAccountId, arrivedDestination, 0, `Transferencia recibida — ${to.name}`, {
        currencyCode: to.currencyCode,
        debit: received,
        credit: 0,
        rate: destinationRate,
      });
      push(from.glAccountId, 0, leftSource, `Transferencia enviada — ${from.name}`, {
        currencyCode: from.currencyCode,
        debit: 0,
        credit: roundAmount(dto.amount),
        rate: sourceRate,
      });

      if (toCents(feeBase) !== 0) {
        const feeAccountId = await this.resolveFeeAccount(manager, organizationId);
        push(feeAccountId, feeBase, 0, 'Comisión bancaria');
      }

      const difference = roundAmount(leftSource - arrivedDestination - feeBase);
      if (toCents(difference) !== 0) {
        const forexAccountId = await this.resolveForexAccount(manager, organizationId);
        push(
          forexAccountId,
          difference > 0 ? difference : 0,
          difference < 0 ? Math.abs(difference) : 0,
          'Diferencia cambiaria en transferencia',
        );
      }

      const entry = await this.posting.createWithManager(
        manager,
        {
          date: toIsoDate(dto.date),
          description: `Transferencia bancaria: ${dto.description}`,
          journalId: bankJournal.id,
          lines,
        } as CreateJournalEntryDto,
        organizationId,
        { actorUserId, systemReason: 'bank-transfer', source: { type: 'BANK_TRANSFER', id: transfer.id } },
      );

      transfer.journalEntryId = entry.id;
      const saved = await manager.save(transfer);

      this.logger.log(
        `Transferencia ${saved.id.slice(0, 8)} contabilizada en ${entry.entryNumber}.`,
      );
      return saved;
    });
  }

  /**
   * Transfers, newest first, a page at a time.
   *
   * This returned every transfer the tenant had ever made, in one array, with the whole entity
   * graph behind it. A treasury that moves funds daily crosses ten thousand rows in a few years,
   * and the response — and the memory to build it — grows without limit.
   */
  async findAllTransfers(
    organizationId: string,
    paging: { page?: number; pageSize?: number } = {},
  ): Promise<Page<BankTransfer>> {
    const window = resolvePaging(paging.page, paging.pageSize);
    const [items, total] = await this.dataSource.getRepository(BankTransfer).findAndCount({
      where: { organizationId },
      order: { date: 'DESC', createdAt: 'DESC' },
      skip: window.skip,
      take: window.take,
    });
    return toPage(items, total, window);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Helpers
  // ───────────────────────────────────────────────────────────────────────────

  private async loadBankAccount(
    manager: EntityManager,
    id: string,
    organizationId: string,
  ): Promise<BankAccount> {
    const account = await manager.findOneBy(BankAccount, { id, organizationId });
    if (!account) throw new NotFoundError('treasury.bank_account_does_not_exist_does');
    if (!account.isActive) {
      throw new BadRequestError('treasury.bank_account_name_inactive_cannot_take', { name: account.name });
    }
    return account;
  }

  /**
   * Where a bank charge is booked.
   *
   * A fee is a cost of banking, not an exchange difference, so it does not share the forex account:
   * netting them would hide the charge inside a line an accountant reads as currency movement.
   */
  private async resolveFeeAccount(
    manager: EntityManager,
    organizationId: string,
  ): Promise<string> {
    const settings = await manager.findOneBy(OrganizationSettings, { organizationId });
    const feeAccountId =
      settings?.defaultBankFeesAccountId ?? settings?.defaultForexGainLossAccountId;
    if (!feeAccountId) {
      throw new BadRequestError('treasury.no_bank_fees_account_has_configured');
    }
    return feeAccountId;
  }

  private async resolveForexAccount(
    manager: EntityManager,
    organizationId: string,
  ): Promise<string> {
    const account = await manager.findOne(Account, {
      where: { organizationId, systemRole: AccountRole.FOREX_GAIN_LOSS },
    });
    if (account) return account.id;

    const settings = await manager.findOneBy(OrganizationSettings, { organizationId });
    if (!settings?.defaultForexGainLossAccountId) {
      throw new BadRequestError('treasury.no_exchange_difference_account_has_configured');
    }
    return settings.defaultForexGainLossAccountId;
  }
}
