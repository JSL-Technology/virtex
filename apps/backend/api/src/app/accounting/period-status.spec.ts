import { EntityManager } from 'typeorm';
import { resolvePostingPeriod } from './period-status';
import { AccountingPeriod, PeriodStatus } from './entities/accounting-period.entity';
import { FiscalYear, FiscalYearStatus } from './entities/fiscal-year.entity';
import { LedgerSettings } from './settings/ledger-settings.entity';
import * as fiscalCalendar from './provisioning/fiscal-calendar';
import { fiscalDate, organizationTimeZone } from '../shared/fiscal-clock';

/**
 * Which period a posting date lands in, and when a fiscal year opens for it. These run with a mocked
 * manager — the behaviour under test is which lookups happen, which refusal is raised and when the
 * calendar is materialised, not SQL.
 *
 * A posting into a year nobody has opened used to dead-end on «la fecha no pertenece a ningún
 * período»; it opens that year the first time a transaction needs it, never into a sealed book —
 * and never for a date past the company's horizon (FIN-JE-02): a year mistyped by one opened a
 * whole fiscal year.
 */
jest.mock('./provisioning/fiscal-calendar');

const ensureMock = fiscalCalendar.ensureFiscalYearWithPeriods as jest.Mock;
const ORG = 'org-1';
/** The company's today, on the clock the function reads (no country, no zone: the default). */
const today = fiscalDate(organizationTimeZone({ country: null, timezone: null }));
const addDays = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

function openPeriod(name = 'Test', endDate = addDays(today, 10)): AccountingPeriod {
  return {
    id: `p-${name}`,
    name,
    endDate,
    status: PeriodStatus.OPEN,
    generalLedgerStatus: PeriodStatus.OPEN,
    accountsPayableStatus: PeriodStatus.OPEN,
    accountsReceivableStatus: PeriodStatus.OPEN,
    inventoryStatus: PeriodStatus.OPEN,
  } as unknown as AccountingPeriod;
}

/**
 * A manager over a scripted calendar: `periods` answers «which period covers this date», in order,
 * for each lookup after the horizon's own (today's period, `current`); `fiscalYear` answers the
 * lookup of the year that covers a date; `days` is the company's horizon setting. `held` lists the
 * lock each lookup of a period asked for, inside the posting's transaction.
 */
function managerFor(options: {
  /** The ledger's posting horizon (`ledger_settings.max_future_posting_days`, ARQ-03). */
  days?: number;
  /** The end of the period a close on this transaction is closing (`app.closing_through`). */
  closing?: string | null;
  current?: AccountingPeriod | null;
  periods?: Array<AccountingPeriod | null>;
  fiscalYear?: { status: FiscalYearStatus } | null;
}) {
  const periods = [...(options.periods ?? [])];
  const held: unknown[] = [];
  const findOne = jest.fn(async (entity: { name: string }, { where, lock }: { where: { startDate: { value: string } }; lock?: unknown }) => {
    if (entity === FiscalYear) return options.fiscalYear ?? null;
    // The ledger's own settings row (ARQ-03); 31 is the schema default.
    if (entity === LedgerSettings) return { organizationId: ORG, maxFuturePostingDays: options.days ?? 31 };
    if (entity === AccountingPeriod) {
      held.push(lock);
      if (where.startDate.value === today && options.current !== undefined) return options.current;
      return periods.length ? periods.shift() : null;
    }
    if (entity.name === 'Organization') return { country: null, timezone: null };
    return null;
  });
  const manager = {
    query: jest.fn(async (sql: string) => (sql.includes('current_setting') ? [{ closing: options.closing ?? null }] : [])),
    findOne,
    connection: { subscribers: [], getMetadata: ({ name }: { name: string }) => ({ tableName: name }) },
    queryRunner: { isTransactionActive: true },
  } as unknown as EntityManager;
  return { manager, held };
}

describe('resolvePostingPeriod', () => {
  beforeEach(() => ensureMock.mockReset());

  it('returns the covering period and creates nothing when one exists', async () => {
    const period = openPeriod('Now');
    const { manager } = managerFor({ current: period, periods: [period] });

    await expect(resolvePostingPeriod(manager, ORG, addDays(today, 2))).resolves.toBe(period);
    expect(ensureMock).not.toHaveBeenCalled();
  });

  // What the lock then sees when a close was under way is PostgreSQL's: `posting-period.integration.spec`.
  it('reads the period with its shared lock, and decides on what that read says (GL-04)', async () => {
    const closed = { ...openPeriod('Now'), status: PeriodStatus.CLOSED } as AccountingPeriod;
    const { manager, held } = managerFor({ current: closed });

    await expect(resolvePostingPeriod(manager, ORG, today)).rejects.toMatchObject({
      messageKey: 'accounting.transaction_date_falls_accounting_period_name',
      status: 409,
    });
    expect(held).toEqual([{ mode: 'pessimistic_read' }]);
  });

  it('refuses, as unprocessable, a date no period covers when creation was not requested', async () => {
    const { manager } = managerFor({ current: null, periods: [null] });

    await expect(resolvePostingPeriod(manager, ORG, today)).rejects.toMatchObject({
      messageKey: 'accounting.transaction_date_p1_does_not_fall',
      status: 422,
    });
    expect(ensureMock).not.toHaveBeenCalled();
  });

  it('opens the calendar-year fiscal year on demand, within the horizon, and resolves the new period', async () => {
    const date = addDays(today, 60);
    const period = openPeriod('Materialised', date);
    // A company that allows postings a year ahead; nothing covers the date, nor does a fiscal year.
    const { manager } = managerFor({ days: 366, current: null, periods: [null, period], fiscalYear: null });

    await expect(resolvePostingPeriod(manager, ORG, date, undefined, { createIfMissing: true })).resolves.toBe(period);
    expect(ensureMock).toHaveBeenCalledWith(manager, ORG, `${date.slice(0, 4)}-01-01`, 12);
  });

  it('refuses a date past the horizon before any year can open for it (FIN-JE-02)', async () => {
    // The default horizon: thirty-one days. A year mistyped by one is far past it.
    const current = openPeriod('Now', addDays(today, 10));
    const { manager } = managerFor({ current });
    const mistyped = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;

    await expect(resolvePostingPeriod(manager, ORG, mistyped, undefined, { createIfMissing: true })).rejects.toMatchObject({
      messageKey: 'accounting.posting_date_beyond_horizon',
      status: 422,
      params: { date: mistyped, limit: addDays(today, 31), days: 31 },
    });
    expect(ensureMock).not.toHaveBeenCalled();
  });

  it('never ends the horizon before the end of the current period: a month-end entry always fits', async () => {
    // No days ahead at all, and the period runs ten more days.
    const current = openPeriod('Now', addDays(today, 10));
    const { manager } = managerFor({ days: 0, current, periods: [current] });

    await expect(resolvePostingPeriod(manager, ORG, addDays(today, 10))).resolves.toBe(current);
    await expect(resolvePostingPeriod(managerFor({ days: 0, current }).manager, ORG, addDays(today, 11))).rejects.toMatchObject({
      messageKey: 'accounting.posting_date_beyond_horizon',
      params: { limit: addDays(today, 10), days: 0 },
    });
  });

  it('lets a close date its own postings through the period it closes, even a close made early', async () => {
    // Closing a period that ends in two months: its depreciation and its result transfer are dated
    // at that end, past the horizon — allowed on the close's transaction, and only there.
    const end = addDays(today, 60);
    const period = openPeriod('Early', end);
    const { manager } = managerFor({ closing: end, current: null, periods: [period] });
    await expect(resolvePostingPeriod(manager, ORG, end)).resolves.toBe(period);
    await expect(resolvePostingPeriod(managerFor({ closing: end, current: null }).manager, ORG, addDays(end, 1))).rejects.toMatchObject({
      messageKey: 'accounting.posting_date_beyond_horizon',
    });
  });

  it('will not open a year outside the sane window even when the horizon would allow it', async () => {
    // A horizon of a year, and a date more than fifteen years back: no calendar conjured for it.
    const { manager } = managerFor({ days: 366, current: null, periods: [null], fiscalYear: null });
    const farBack = `${Number(today.slice(0, 4)) - 20}-03-15`;

    await expect(resolvePostingPeriod(manager, ORG, farBack, undefined, { createIfMissing: true })).rejects.toMatchObject({
      messageKey: 'accounting.transaction_date_p1_does_not_fall',
    });
    expect(ensureMock).not.toHaveBeenCalled();
  });

  it('never reopens a closed or locked fiscal year', async () => {
    const { manager } = managerFor({ current: null, periods: [null], fiscalYear: { status: FiscalYearStatus.CLOSED } });

    await expect(resolvePostingPeriod(manager, ORG, today, undefined, { createIfMissing: true })).rejects.toMatchObject({
      messageKey: 'accounting.transaction_date_p1_does_not_fall',
    });
    expect(ensureMock).not.toHaveBeenCalled();
  });
});
