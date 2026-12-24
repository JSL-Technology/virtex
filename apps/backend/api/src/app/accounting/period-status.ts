import { EntityManager, LessThanOrEqual, MoreThanOrEqual } from 'typeorm';
import {
  AccountingPeriod,
  ModuleSlug,
  PeriodStatus,
} from './entities/accounting-period.entity';
import { followingFiscalYear, openFollowingFiscalYear } from './provisioning/fiscal-calendar';
import { ConflictError, UnprocessableEntityError } from '../i18n/localized.exception';
import { toIsoDate } from '../chart-of-accounts/account-balances.service';
import { companySettingsOf } from '../organizations/contracts/company.contract';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';

/**
 * Whether a date may be posted to, and by which subledger.
 *
 * ## Why this is a plain function
 *
 * It is needed by the posting path, by the HTTP guard that runs before it, and by the close. A
 * Nest provider would make `JournalEntriesModule` and `AccountingModule` mutually dependent, so
 * this takes an `EntityManager` and stays out of the DI graph. Having one implementation is the
 * point: the guard and the service used to check different things, and the four per-module period
 * statuses were checked by neither.
 *
 * ## The module statuses were decoration
 *
 * `accounting_periods` carries `gl_status`, `ap_status`, `ar_status` and `inv_status`, and the API
 * exposes routes to close and reopen each. Nothing read them. Closing accounts payable for March
 * did not stop a March supplier invoice from being booked. Every caller now names the subledger it
 * is posting on behalf of, and both that status and the period's overall status have to be open.
 */
export async function resolvePostingPeriod(
  manager: EntityManager,
  organizationId: string,
  date: Date | string,
  module: ModuleSlug = ModuleSlug.GL,
  options: {
    /**
     * Allow the entry into a period that has been closed.
     *
     * The single exception, and it exists for one entry type: an audit adjustment. An external
     * audit's whole purpose is to correct a year that has already been closed, and the previous
     * arrangement made that impossible — `createAuditAdjustment` required a fiscal year that was
     * *not* open, and then posted through this function, which refuses every closed period. The
     * two requirements could not both be met, so the feature could not run at all.
     *
     * Never granted for a locked (archived) fiscal year, which is checked by the caller, and never
     * for an ordinary posting. The posting says so in its context (`PostingContext.allowClosedPeriod`)
     * and carries its own `system_reason`, and reaches this point only through an approved proposal —
     * so the exception is visible in the ledger rather than being a hole in the period control. It is
     * never read off the entry's type: a reversal inherits the type, not the exception.
     */
    allowClosedPeriod?: boolean;
    /**
     * Open the company's NEXT fiscal year when the date falls in it and nobody has opened it yet, so
     * the first sale of the year does not have to wait for an accountant. Only the year that follows
     * the last one, only within the posting horizon, and in the caller's transaction: a posting that
     * is refused leaves no year behind.
     *
     * Never the past (C-07). A single rejected entry dated 2016 used to leave the year 2016 open with
     * its twelve periods, and January 2026 could not then be closed because ten years of «earlier
     * periods» were open. An earlier year is opened on purpose, with its own permission, from Periods.
     */
    openNextYear?: boolean;
  } = {},
): Promise<AccountingPeriod> {
  const isoDate = toIsoDate(date);
  // Read with a shared lock for the rest of the posting transaction: a close (which takes the row
  // exclusively) either finishes first — and this sees CLOSED — or waits for this posting to commit.
  // Postings do not block each other. (Audit 2026-10-31, GL-04.)
  const found = await findOpenablePeriod(manager, organizationId, isoDate, { held: true });
  let period = found === 'next-year' ? null : found;
  if (!period && options.openNextYear) {
    await openFollowingFiscalYear(manager, organizationId);
    period = await findPeriodCovering(manager, organizationId, isoDate, { held: true });
  }
  if (!period) throw noPeriodFor(isoDate);

  assertPeriodAdmits(period, module, options.allowClosedPeriod === true);
  return period;
}

/**
 * The same question asked without answering it for good: what `resolvePostingPeriod` would refuse, it
 * refuses, and it writes and locks nothing. For what runs before the posting — a request guard, a form
 * checking a draft — where opening a year would outlive the refusal of the request itself (C-07).
 *
 * @returns the period, or null when the posting itself will open it as part of the next year.
 */
export async function checkPostingPeriod(
  manager: EntityManager,
  organizationId: string,
  date: Date | string,
  module: ModuleSlug = ModuleSlug.GL,
): Promise<AccountingPeriod | null> {
  const period = await findOpenablePeriod(manager, organizationId, toIsoDate(date));
  if (period === 'next-year') return null;
  assertPeriodAdmits(period, module, false);
  return period;
}

/**
 * Whether an entry of that date would be admitted now, for what has another date to fall back on: a
 * correction of a closed month goes on today's. Only a refusal of the date is a «no»; a database that
 * does not answer is an error, and used to be read as «no» and post on the wrong day.
 */
export async function admitsPosting(manager: EntityManager, organizationId: string, date: Date | string): Promise<boolean> {
  try {
    await checkPostingPeriod(manager, organizationId, date);
    return true;
  } catch (error) {
    if (error instanceof ConflictError || error instanceof UnprocessableEntityError) return false;
    throw error;
  }
}

/** The period covering the date, or `next-year` when the company's next year would; refused otherwise. */
async function findOpenablePeriod(
  manager: EntityManager,
  organizationId: string,
  isoDate: string,
  lock: { held?: boolean } = {},
): Promise<AccountingPeriod | 'next-year'> {
  // Before anything else: a date past the company's horizon is refused, whatever periods exist
  // (FIN-JE-02). The days its settings allow are enough for nearly every posting; only a later date
  // needs the periods looked at.
  if (isoDate > (await daysAllowed(manager, organizationId)).ahead) {
    const horizon = await postingHorizon(manager, organizationId);
    if (isoDate > horizon.limit) {
      throw new UnprocessableEntityError('accounting.posting_date_beyond_horizon', {
        date: isoDate,
        limit: horizon.limit,
        days: horizon.days,
      });
    }
  }
  const period = await findPeriodCovering(manager, organizationId, isoDate, lock);
  if (period) return period;
  const next = await followingFiscalYear(manager, organizationId);
  if (next && isoDate >= next.startDate && isoDate <= next.endDate) return 'next-year';
  throw noPeriodFor(isoDate);
}

function noPeriodFor(isoDate: string): UnprocessableEntityError {
  return new UnprocessableEntityError('accounting.transaction_date_p1_does_not_fall', { p1: isoDate });
}

function assertPeriodAdmits(period: AccountingPeriod, module: ModuleSlug, allowClosedPeriod: boolean): void {
  if (period.status === PeriodStatus.CLOSED && !allowClosedPeriod) {
    throw new ConflictError(
      'accounting.transaction_date_falls_accounting_period_name',
      { name: period.name },
    );
  }

  // The subledger windows are not waived by the exception above: an audit adjustment is a general
  // ledger entry, and letting it into a closed payables month would put it in a subledger the
  // taxpayer has already reported from.
  //
  // The general ledger's own window IS waived, and only for that exception: closing a period closes
  // the ledger with it (the year-end close closes every module), so refusing an audit adjustment
  // because the *ledger* is closed refused it in the one situation it exists for — a closed year —
  // and every proposal failed with «the GL module is closed for Diciembre» (a 500, at that).
  const waived = allowClosedPeriod && module === ModuleSlug.GL;
  if (!waived && moduleStatusOf(period, module) === PeriodStatus.CLOSED) {
    throw new ConflictError('accounting.module_module_closed_period_name', {
      name: period.name,
      module,
    });
  }
}

/** The horizon when a company's settings have none: the column's own default. */
export const DEFAULT_MAX_FUTURE_POSTING_DAYS = 31;

/**
 * The transaction-local setting a close writes: the last day of the period (or fiscal year) it is
 * closing. The entries the close itself books — depreciation, revaluation, the restatement for
 * inflation, the result transfer — are dated at that period's end, which a close made before the
 * period ends (`closeBeforeItEnds`) puts past the horizon; within that close, and only there, the
 * horizon reaches the end of what is being closed. `set_config(…, true)` scopes it to the
 * transaction: it is gone at commit, and nothing outside the database can set it.
 */
export const CLOSING_THROUGH_SETTING = 'app.closing_through';

/** Lets the postings of a close, on its transaction, be dated up to `endDate` (see above). */
export async function allowPostingsThrough(manager: EntityManager, endDate: Date | string): Promise<void> {
  await manager.query(`SELECT set_config($1, $2, true)`, [CLOSING_THROUGH_SETTING, toIsoDate(endDate)]);
}

/** The end of the period a close running on this transaction is closing, or null outside one. */
export async function closingThrough(manager: EntityManager): Promise<string | null> {
  const [row] = await manager.query(`SELECT NULLIF(current_setting($1, true), '') AS closing`, [CLOSING_THROUGH_SETTING]);
  return row?.closing ?? null;
}

/** `YYYY-MM-DD` plus `days`, on the calendar. */
function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * The last date a posting may carry for a company (FIN-JE-02): its today, on its own clock, plus
 * the days its settings allow (`max_future_posting_days`) — and never before the end of the period
 * today falls in, so a month-end accrual or the month's depreciation can always be dated at the
 * period's end, whatever the setting.
 *
 * There was no limit, and a posting into a year with no calendar opened that year and its twelve
 * periods to receive it: a year mistyped by one changed the calendar. Exported for the forms that
 * want to say so before the person saves.
 */
export async function postingHorizon(
  manager: EntityManager,
  organizationId: string,
): Promise<{ today: string; limit: string; days: number }> {
  const { today, days, ahead } = await daysAllowed(manager, organizationId);
  const closing = await closingThrough(manager);
  const current = await findPeriodCovering(manager, organizationId, today);
  const periodEnd = current ? toIsoDate(current.endDate) : null;
  // The latest of: today plus the days allowed, the end of today's period, and the end of the
  // period a close on this transaction is closing.
  const limit = [ahead, periodEnd, closing && /^\d{4}-\d{2}-\d{2}$/.test(closing) ? closing : null]
    .filter((date): date is string => Boolean(date))
    .reduce((latest, date) => (date > latest ? date : latest));
  return { today, limit, days };
}

/** The company's today, the days its settings let a posting run ahead of it, and the date they reach. */
async function daysAllowed(manager: EntityManager, organizationId: string): Promise<{ today: string; days: number; ahead: string }> {
  const today = await organizationToday(manager, organizationId);
  const days = (await companySettingsOf(manager, organizationId))?.maxFuturePostingDays ?? DEFAULT_MAX_FUTURE_POSTING_DAYS;
  return { today, days, ahead: addDays(today, days) };
}

/** The property on the period that carries `module`'s own open/closed state. */
export function moduleStatusColumn(module: ModuleSlug): keyof AccountingPeriod {
  switch (module) {
    case ModuleSlug.GL:
      return 'generalLedgerStatus';
    case ModuleSlug.AP:
      return 'accountsPayableStatus';
    case ModuleSlug.AR:
      return 'accountsReceivableStatus';
    case ModuleSlug.INVENTORY:
      return 'inventoryStatus';
    default: {
      const exhaustive: never = module;
      throw new Error(`Unknown accounting module: ${String(exhaustive)}`);
    }
  }
}

export function moduleStatusOf(
  period: AccountingPeriod,
  module: ModuleSlug,
): PeriodStatus {
  return period[moduleStatusColumn(module)] as PeriodStatus;
}

/**
 * The open/closed period whose window contains `isoDate`, or null.
 *
 * Exported for the documents that must check a date *before* posting — while it is still a draft
 * the person can correct — without the side effect `resolvePostingPeriod({ openNextYear })`
 * has of opening the next fiscal year.
 */
export function findPeriodCovering(
  manager: EntityManager,
  organizationId: string,
  isoDate: string,
  /** With a shared lock, for who posts on this transaction. */
  { held = false }: { held?: boolean } = {},
): Promise<AccountingPeriod | null> {
  return manager.findOne(AccountingPeriod, {
    ...(held && manager.queryRunner?.isTransactionActive ? { lock: { mode: 'pessimistic_read' as const } } : {}),
    where: {
      organizationId,
      startDate: LessThanOrEqual(isoDate as unknown as Date),
      endDate: MoreThanOrEqual(isoDate as unknown as Date),
    },
  });
}
