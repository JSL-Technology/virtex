import { LEDGER_STATUSES } from '../journal-entries/entities/journal-entry.entity';
import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager, SelectQueryBuilder } from 'typeorm';
import { JournalEntryLine } from '../journal-entries/entities/journal-entry-line.entity';
import {
  JournalEntryType,
} from '../journal-entries/entities/journal-entry.entity';
import { Account, AccountType } from './entities/account.entity';
import { previousDay, toIsoDate } from '../common/dates';

/**
 * Account balances, derived from the journal.
 *
 * ## Why there is no balance table
 *
 * There used to be two, and they disagreed with each other and with the journal.
 *
 * `account_balances` held one cumulative figure per (account, ledger) with no period dimension,
 * incremented by deltas from a BullMQ worker after the posting transaction committed. That made a
 * balance *eventually* consistent with the entry that caused it: a job that exhausted its retries,
 * or a worker that died between the SQL commit and the queue acknowledgement, left the figure
 * permanently wrong with nothing to detect it and no way to recompute it. It also meant the close
 * read balances that did not yet include the depreciation and revaluation entries the close itself
 * had just posted, and that "carry the balance forward" had to be expressed as a journal entry
 * re-posting every balance-sheet account — which the worker then added on top of the balance it was
 * supposed to be carrying, doubling the balance sheet at every close.
 *
 * `monthly_account_balances` was a nightly full recompute with no ledger column at all, which the
 * balance sheet and income statement nonetheless filtered on. Their primary code path could not run.
 *
 * Both are gone. Every balance in the product is now a `SUM` over `journal_entry_line_valuations`
 * joined to its entry, computed at read time. A balance cannot drift from the journal because it
 * *is* the journal, there is nothing to rebuild, nothing to reconcile, and a posting is visible to
 * the next read the instant its transaction commits — including to a caller reading through the
 * same `EntityManager` inside that transaction, which is what the close depends on.
 *
 * If a rollup is ever needed for scale, it belongs behind this interface, where it can be validated
 * against these queries rather than replacing them.
 *
 * ## The sign convention, stated once
 *
 * Every figure this service returns is **signed**: `debit − credit`.
 *
 * That makes an asset or expense with normal activity positive, and a liability, equity or revenue
 * account negative. It is the convention the database rows are in, so no method here silently flips
 * it. Presenting revenue as a positive number, or deciding which side of a closing entry an account
 * belongs on, is a separate step — `toNaturalAmount` and `closingSideFor` below — and the
 * arithmetic lives in exactly one place because getting it wrong in two places independently is
 * what produced a close that skipped every revenue account and a year-end close that could not
 * balance.
 *
 * ## Posted only
 *
 * Every query filters `status = POSTED`. A draft entry has its lines persisted, so a report that
 * omits this filter silently counts entries nobody approved, and superseded entries kept for
 * lineage. The filter is applied here rather than at each call site, because the call sites are
 * where it went missing.
 */

/** A signed balance per account: `debit − credit`. */
export type SignedBalances = Map<string, number>;

/** An {@link AccountMovement} and the dimension combination it was posted under. */
export interface TaggedAccountMovement extends AccountMovement {
  dimensions: Record<string, string> | null;
}

export interface AccountMovement {
  accountId: string;
  debit: number;
  credit: number;
}

/**
 * Why a movement's originating entry matters to the cash flow statement.
 *
 * Under IAS 7 and ASC 230 three questions about a movement cannot be answered from the account it
 * touched, only from the entry that produced it:
 *
 * - Did any cash change hands? An entry with no cash leg is a non-cash transaction (IAS 7.43): it
 *   is disclosed, and it must not appear as an investing outflow and a financing inflow that
 *   happen to cancel — which is precisely how "asset acquired under a finance lease" was being
 *   presented.
 * - Was it the period-end revaluation? The effect of exchange-rate changes on cash is a separate
 *   reconciling line (IAS 7.28, ASC 230-10-45-25), and by account category an unrealised
 *   revaluation of a dollar bank account is indistinguishable from a deposit into it.
 * - Everything else is an ordinary transaction and classifies by the account, as before.
 */
export type CashFlowOrigin = 'CASH_TRANSACTION' | 'EXCHANGE_REVALUATION' | 'NON_CASH_TRANSACTION';

/** A movement, split gross into debits and credits, and tagged with what produced it. */
export interface ClassifiedMovement extends AccountMovement {
  origin: CashFlowOrigin;
}

/** The `system_reason` the currency revaluation batch stamps on the entries it posts. */
export const FX_REVALUATION_REASON = 'fx-revaluation';

export interface BalanceScope {
  organizationId: string;
  ledgerId: string;
  /** Restrict to these accounts. Omit for every account with activity. */
  accountIds?: string[];
  /** Analytical dimension filters, as `{ dimensionKey: valueId }`. */
  dimensions?: Record<string, string>;
  /**
   * Leave the annual closing entry out.
   *
   * The entry that moves the year's result to retained earnings debits every revenue account and
   * credits every expense account by its own balance. Any report that sums the movement of those
   * accounts over a range containing it therefore reads **zero** — which is what the income
   * statement of a closed year did.
   *
   * Set by the income statement and by `netIncome`. Deliberately not set by the result transfer
   * itself, which closes what the accounts actually hold (C-42), nor by the balance sheet — where the closing entry is exactly what keeps a closed year out of
   * `unclosedResult` — nor by the trial balance or the general ledger, which are books of record
   * and must show every posting.
   */
  excludeClosingEntries?: boolean;
}

/** An open balance in a currency other than the books', on one account — and with one party, when asked by party. */
export interface ForeignPosition {
  accountId: string;
  currencyCode: string;
  customerId: string | null;
  supplierId: string | null;
  /** In its own currency. */
  documentBalance: number;
  /** What the ledger carries it at. */
  carryingAmount: number;
}

export interface TrialBalanceRow {
  accountId: string;
  openingBalance: number;
  debit: number;
  credit: number;
  closingBalance: number;
}

/**
 * Dates cross every boundary in this module as `YYYY-MM-DD` strings, so no timezone can shift a
 * posting by a day.
 *
 * The implementation moved to `common/dates`, where the rest of the product can reach it without
 * importing the balances service to get at a date helper — and where it validates its input rather
 * than slicing whatever it is handed. Re-exported here because half the codebase imports these two
 * names from this file.
 */
export { toIsoDate, previousDay } from '../common/dates';
export type { IsoDate } from '../common/dates';

@Injectable()
export class AccountBalancesService {
  constructor(private readonly dataSource: DataSource) {}

  private manager(manager?: EntityManager): EntityManager {
    return manager ?? this.dataSource.manager;
  }

  /**
   * The shared skeleton of every balance query.
   *
   * Joins line → entry → valuation, scopes to the tenant and ledger, and restricts to posted
   * entries. Callers add only their own date predicate.
   */
  private baseQuery(
    manager: EntityManager,
    scope: BalanceScope,
  ): SelectQueryBuilder<JournalEntryLine> {
    const qb = manager
      .createQueryBuilder(JournalEntryLine, 'line')
      .innerJoin('line.journalEntry', 'entry')
      .innerJoin('line.valuations', 'valuation')
      .where('entry.organizationId = :organizationId', {
        organizationId: scope.organizationId,
      })
      .andWhere('entry.status IN (:...ledgerStatuses)', {
        ledgerStatuses: LEDGER_STATUSES,
      })
      .andWhere('valuation.ledgerId = :ledgerId', { ledgerId: scope.ledgerId });

    if (scope.excludeClosingEntries) {
      qb.andWhere('entry.entryType != :closingType', {
        closingType: JournalEntryType.CLOSING_ENTRY,
      });
    }

    if (scope.accountIds) {
      if (scope.accountIds.length === 0) {
        // An explicit empty selection means "no accounts", not "every account".
        qb.andWhere('1 = 0');
      } else {
        qb.andWhere('line.accountId IN (:...scopedAccountIds)', {
          scopedAccountIds: scope.accountIds,
        });
      }
    }

    for (const [index, [dimensionKey, valueId]] of Object.entries(
      scope.dimensions ?? {},
    ).entries()) {
      // Parameter names are generated, never interpolated from the key, so a dimension
      // named like a bind parameter cannot collide with or escape the query.
      const keyParam = `dimKey${index}`;
      const valueParam = `dimValue${index}`;
      qb.andWhere(`line.dimensions ->> :${keyParam} = :${valueParam}`, {
        [keyParam]: dimensionKey,
        [valueParam]: valueId,
      });
    }

    return qb;
  }

  /**
   * Debits and credits per account over a closed date interval, both ends inclusive.
   *
   * Accounts with no activity in the interval are absent from the result rather than present with
   * zeroes — callers that need a full chart of accounts join this onto their own account list.
   */
  async movements(
    scope: BalanceScope & { from: Date | string; to: Date | string },
    manager?: EntityManager,
  ): Promise<AccountMovement[]> {
    const rows = await this.baseQuery(this.manager(manager), scope)
      .andWhere('entry.date BETWEEN :from AND :to', {
        from: toIsoDate(scope.from),
        to: toIsoDate(scope.to),
      })
      .select('line.accountId', 'accountId')
      .addSelect('COALESCE(SUM(valuation.debit), 0)', 'debit')
      .addSelect('COALESCE(SUM(valuation.credit), 0)', 'credit')
      .groupBy('line.accountId')
      .getRawMany<{ accountId: string; debit: string; credit: string }>();

    return rows.map((row) => ({
      accountId: row.accountId,
      debit: Number(row.debit),
      credit: Number(row.credit),
    }));
  }

  /**
   * The same movements, split by the dimension combination each one was posted under.
   *
   * The year-end close needs this. It used to close one line per ACCOUNT, with no tags, which was
   * wrong twice over: a mandatory dimension rule on a result account refused the closing entry
   * outright — `readiness` said `canClose: true` and the close answered 400 — and, where it did
   * post, the profit and loss by cost centre did not go to zero, because a single untagged line
   * of 100 does not cancel 60 on one centre and 40 on another (FIN-AC-01).
   *
   * A tenant with no dimensions gets exactly what `movements` gives it: `dimensions` is null on
   * every line, so the grouping collapses to one row per account. There is no branch.
   *
   * `jsonb` normalises key order, so `{a,b}` and `{b,a}` are the same group.
   */
  async movementsByDimension(
    scope: BalanceScope & { from: Date | string; to: Date | string },
    manager?: EntityManager,
  ): Promise<TaggedAccountMovement[]> {
    const rows = await this.baseQuery(this.manager(manager), scope)
      .andWhere('entry.date BETWEEN :from AND :to', {
        from: toIsoDate(scope.from),
        to: toIsoDate(scope.to),
      })
      .select('line.accountId', 'accountId')
      .addSelect('line.dimensions', 'dimensions')
      .addSelect('COALESCE(SUM(valuation.debit), 0)', 'debit')
      .addSelect('COALESCE(SUM(valuation.credit), 0)', 'credit')
      .groupBy('line.accountId')
      .addGroupBy('line.dimensions')
      .getRawMany<{ accountId: string; dimensions: Record<string, string> | null; debit: string; credit: string }>();

    return rows.map((row) => ({
      accountId: row.accountId,
      dimensions: row.dimensions ?? null,
      debit: Number(row.debit),
      credit: Number(row.credit),
    }));
  }

  /**
   * Movements over an interval, each tagged with what produced the entry behind it.
   *
   * The cash flow statement is the only caller, and it is the only report that cannot be built
   * from account categories alone — see `CashFlowOrigin` for the three questions that need the
   * entry rather than the account.
   *
   * Debits and credits stay separate rather than being netted here, because IAS 7.21 and
   * ASC 230-10-45-7 require investing and financing activities to be presented gross: proceeds
   * from selling a machine and the cost of buying another are two lines, not the difference
   * between them.
   *
   * One aggregated query. The alternative — reading the period's lines and grouping in the
   * application — moves a year of a busy tenant's journal through the process to produce a page
   * of figures.
   */
  async classifiedMovements(
    scope: BalanceScope & {
      from: Date | string;
      to: Date | string;
      /** The accounts that count as cash. An entry touching one of them moved cash. */
      cashAccountIds: string[];
    },
    manager?: EntityManager,
  ): Promise<ClassifiedMovement[]> {
    if (scope.cashAccountIds.length === 0) return [];

    const qb = this.baseQuery(this.manager(manager), scope).andWhere(
      'entry.date BETWEEN :from AND :to',
      { from: toIsoDate(scope.from), to: toIsoDate(scope.to) },
    );

    // Does this entry have a cash leg? Asked of the entry's own lines, without the ledger and
    // dimension filters the outer query carries: a line is part of the entry whether or not the
    // report is looking at it, and an entry that moved cash does not stop having moved cash
    // because the reader filtered to a cost centre.
    const cashLeg = `EXISTS (
      SELECT 1 FROM "journal_entry_lines" cash_line
       WHERE cash_line."journal_entry_id" = entry."id"
         AND cash_line."account_id" IN (:...cashFlowCashAccountIds)
    )`;

    const rows = await qb
      .andWhere('1 = 1')
      .setParameters({
        cashFlowCashAccountIds: scope.cashAccountIds,
        fxReason: FX_REVALUATION_REASON,
      })
      .select('line.accountId', 'accountId')
      .addSelect(
        `CASE
           WHEN entry."system_reason" = :fxReason THEN 'EXCHANGE_REVALUATION'
           WHEN ${cashLeg} THEN 'CASH_TRANSACTION'
           ELSE 'NON_CASH_TRANSACTION'
         END`,
        'origin',
      )
      .addSelect('COALESCE(SUM(valuation.debit), 0)', 'debit')
      .addSelect('COALESCE(SUM(valuation.credit), 0)', 'credit')
      .groupBy('line.accountId')
      .addGroupBy('origin')
      .getRawMany<{ accountId: string; origin: CashFlowOrigin; debit: string; credit: string }>();

    return rows.map((row) => ({
      accountId: row.accountId,
      origin: row.origin,
      debit: Number(row.debit),
      credit: Number(row.credit),
    }));
  }

  /**
   * Signed balance per account for everything posted on or before `asOf`.
   *
   * This is the cumulative figure: it has no period boundary and needs none, because the entries
   * carry their own dates. It is what a balance sheet reads.
   */
  async balancesAsOf(
    scope: BalanceScope & { asOf: Date | string },
    manager?: EntityManager,
  ): Promise<SignedBalances> {
    const rows = await this.baseQuery(this.manager(manager), scope)
      .andWhere('entry.date <= :asOf', { asOf: toIsoDate(scope.asOf) })
      .select('line.accountId', 'accountId')
      .addSelect('COALESCE(SUM(valuation.debit - valuation.credit), 0)', 'balance')
      .groupBy('line.accountId')
      .getRawMany<{ accountId: string; balance: string }>();

    return new Map(rows.map((row) => [row.accountId, Number(row.balance)]));
  }

  /** The signed balance of a single account as at a date. Zero when it has never been posted to. */
  async balanceOf(
    accountId: string,
    scope: Omit<BalanceScope, 'accountIds'> & { asOf: Date | string },
    manager?: EntityManager,
  ): Promise<number> {
    const balances = await this.balancesAsOf(
      { ...scope, accountIds: [accountId] },
      manager,
    );
    return balances.get(accountId) ?? 0;
  }

  /**
   * Opening balance, period movement and closing balance per account — the balanza de comprobación.
   *
   * Only accounts that either carry an opening balance or moved during the interval appear.
   * `closingBalance` is `openingBalance + debit − credit` by construction, so the report cannot
   * show a closing figure that disagrees with the movement that produced it.
   */
  async trialBalance(
    scope: BalanceScope & { from: Date | string; to: Date | string },
    manager?: EntityManager,
  ): Promise<TrialBalanceRow[]> {
    const [opening, movements] = await Promise.all([
      this.balancesAsOf({ ...scope, asOf: previousDay(scope.from) }, manager),
      this.movements(scope, manager),
    ]);

    const byAccount = new Map<string, TrialBalanceRow>();
    for (const [accountId, openingBalance] of opening) {
      byAccount.set(accountId, {
        accountId,
        openingBalance,
        debit: 0,
        credit: 0,
        closingBalance: openingBalance,
      });
    }
    for (const movement of movements) {
      const row = byAccount.get(movement.accountId) ?? {
        accountId: movement.accountId,
        openingBalance: 0,
        debit: 0,
        credit: 0,
        closingBalance: 0,
      };
      row.debit = movement.debit;
      row.credit = movement.credit;
      row.closingBalance = row.openingBalance + movement.debit - movement.credit;
      byAccount.set(movement.accountId, row);
    }

    return [...byAccount.values()].filter(
      (row) => row.openingBalance !== 0 || row.debit !== 0 || row.credit !== 0,
    );
  }

  /**
   * Balance per account expressed in the *document* currency, for revaluation.
   *
   * A foreign-currency posting stores both figures: `foreign_currency_debit`/`credit` hold what
   * the document said, and `debit`/`credit` hold what it was worth in ledger currency on the day.
   * Revaluation needs the first, restated at the closing rate, to work out what the second should
   * now be.
   *
   * This used to come from `account_balances.balance_in_foreign_currency`, a column the balance
   * worker never wrote — it only ever updated `balance`. So the revaluation read zero for every
   * account, computed a difference of `0 − carrying amount`, and posted the entire balance of
   * every multicurrency account as an exchange loss, on every period close.
   */
  async foreignCurrencyBalancesAsOf(
    scope: BalanceScope & { asOf: Date | string; currencyCode?: string },
    manager?: EntityManager,
  ): Promise<SignedBalances> {
    const query = this.baseQuery(this.manager(manager), scope)
      .andWhere('entry.date <= :asOf', { asOf: toIsoDate(scope.asOf) })
      // Parenthesised: TypeORM joins conditions with AND as they come, and an OR left bare ends the
      // company, ledger, status, account and date filters above it.
      .andWhere('(line.foreignCurrencyDebit IS NOT NULL OR line.foreignCurrencyCredit IS NOT NULL)');

    // Without this, a control account shared by a dollar and a euro bank account returns the two
    // added together — a number in no currency at all. The revaluation does not pass it because a
    // single account is revalued against a single currency there; the cash position does.
    if (scope.currencyCode) {
      query.andWhere('line.currencyCode = :lineCurrencyCode', {
        lineCurrencyCode: scope.currencyCode,
      });
    }

    const rows = await query
      .select('line.accountId', 'accountId')
      .addSelect(
        'COALESCE(SUM(COALESCE(line.foreignCurrencyDebit, 0) - COALESCE(line.foreignCurrencyCredit, 0)), 0)',
        'balance',
      )
      .groupBy('line.accountId')
      .getRawMany<{ accountId: string; balance: string }>();

    return new Map(rows.map((row) => [row.accountId, Number(row.balance)]));
  }

  /**
   * Open foreign-currency positions as at a date, per (account, currency).
   *
   * For every line that states its own currency: the balance in that currency (`foreign debit −
   * foreign credit`) and what the ledger carries it at (`debit − credit`). A revaluation entry is
   * tagged with the currency and no foreign amount, so it moves the carrying amount alone and the
   * next revaluation restates only what has changed since.
   *
   * By (account, currency) rather than by account: a receivable holds peso and dollar invoices at
   * once, and adding their document amounts together is a number in no currency at all.
   *
   * `byParty` splits each position by the customer or supplier of its lines, for whoever writes back
   * to it: a difference posted on the receivable as one lump belongs to nobody, and the customers'
   * ledger stops adding up to the account (C-08).
   */
  async foreignPositionsAsOf(
    scope: BalanceScope & { asOf: Date | string; byParty?: boolean },
    manager?: EntityManager,
  ): Promise<ForeignPosition[]> {
    const query = this.baseQuery(this.manager(manager), scope)
      .andWhere('entry.date <= :asOf', { asOf: toIsoDate(scope.asOf) })
      .andWhere('line.currencyCode IS NOT NULL')
      .select('line.accountId', 'accountId')
      .addSelect('UPPER(line.currencyCode)', 'currencyCode')
      .addSelect('COALESCE(SUM(COALESCE(line.foreignCurrencyDebit, 0) - COALESCE(line.foreignCurrencyCredit, 0)), 0)', 'documentBalance')
      .addSelect('COALESCE(SUM(valuation.debit - valuation.credit), 0)', 'carryingAmount')
      .groupBy('line.accountId')
      .addGroupBy('UPPER(line.currencyCode)');
    if (scope.byParty) {
      query
        .addSelect('line.customerId', 'customerId')
        .addSelect('line.supplierId', 'supplierId')
        .addGroupBy('line.customerId')
        .addGroupBy('line.supplierId')
        // The same positions give the same entry, line by line, every time.
        .orderBy('line.accountId')
        .addOrderBy('UPPER(line.currencyCode)')
        .addOrderBy('line.customerId', 'ASC', 'NULLS FIRST')
        .addOrderBy('line.supplierId', 'ASC', 'NULLS FIRST');
    }
    const rows = await query.getRawMany<{
      accountId: string;
      currencyCode: string;
      customerId?: string | null;
      supplierId?: string | null;
      documentBalance: string;
      carryingAmount: string;
    }>();
    return rows.map((row) => ({
      accountId: row.accountId,
      currencyCode: row.currencyCode,
      customerId: row.customerId ?? null,
      supplierId: row.supplierId ?? null,
      documentBalance: Number(row.documentBalance),
      carryingAmount: Number(row.carryingAmount),
    }));
  }

  /**
   * Net income over an interval, signed as `revenue − expenses`.
   *
   * Positive is a profit. This is the figure a closing entry moves to retained earnings and the
   * one a balance sheet adds to equity for the unclosed part of the year.
   */
  async netIncome(
    scope: Omit<BalanceScope, 'accountIds'> & { from: Date | string; to: Date | string },
    manager?: EntityManager,
  ): Promise<number> {
    const em = this.manager(manager);
    const resultAccounts = await em.find(Account, {
      where: { organizationId: scope.organizationId },
      select: { id: true, type: true },
    });
    const accountIds = resultAccounts
      .filter(
        (account) =>
          account.type === AccountType.REVENUE || account.type === AccountType.EXPENSE,
      )
      .map((account) => account.id);

    if (accountIds.length === 0) return 0;

    const movements = await this.movements(
      { ...scope, accountIds, excludeClosingEntries: true },
      em,
    );
    // Revenue and expense are both signed `debit − credit`, so revenue is negative and expense
    // positive; the profit is the negation of their sum. Writing it this way means the formula
    // does not need to know which account is which.
    return -movements.reduce(
      (total, movement) => total + movement.debit - movement.credit,
      0,
    );
  }
}

/**
 * A signed balance rendered the way a reader expects to see that account.
 *
 * Assets and expenses keep their sign; liabilities, equity and revenue are negated, so a revenue
 * account that earned 500 reads as `500` rather than `-500`. Presentation only — never store this.
 */
export function toNaturalAmount(type: AccountType, signedBalance: number): number {
  switch (type) {
    case AccountType.ASSET:
    case AccountType.EXPENSE:
      return signedBalance;
    case AccountType.LIABILITY:
    case AccountType.EQUITY:
    case AccountType.REVENUE:
      return -signedBalance;
    default:
      return signedBalance;
  }
}

/**
 * The debit and credit that return an account holding `signedBalance` to zero.
 *
 * This is the whole of the closing-entry arithmetic. An account with a debit balance is closed by
 * crediting it and vice versa, whatever type it is and whatever sign it happens to carry — which is
 * why this takes a balance and not an account type. A contra-revenue account with a debit balance
 * and an expense account with a credit refund balance are handled by the same two lines, and
 * neither can be silently dropped by a filter that only expected one sign.
 */
export function closingSideFor(signedBalance: number): {
  debit: number;
  credit: number;
} {
  if (signedBalance > 0) return { debit: 0, credit: signedBalance };
  if (signedBalance < 0) return { debit: -signedBalance, credit: 0 };
  return { debit: 0, credit: 0 };
}
