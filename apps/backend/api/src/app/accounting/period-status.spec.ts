import { EntityManager } from 'typeorm';
import { checkPostingPeriod, resolvePostingPeriod } from './period-status';
import { AccountingPeriod, PeriodStatus } from './entities/accounting-period.entity';
import * as fiscalCalendar from './provisioning/fiscal-calendar';
import { fiscalDate, organizationTimeZone } from '../shared/fiscal-clock';

/**
 * Which period a posting date lands in, and when a fiscal year opens for it. These run with a mocked
 * manager — the behaviour under test is which lookups happen, which refusal is raised and when the
 * calendar is materialised, not SQL.
 *
 * A posting into the year after the last one opens it, so the first sale of January does not wait for
 * an accountant. No other year: one mistyped as 2016 created a fiscal year of twelve open months,
 * and the request that created it had been refused (C-07). And never for a date past the company's
 * horizon (FIN-JE-02).
 */
jest.mock('./provisioning/fiscal-calendar');

const openMock = fiscalCalendar.openFollowingFiscalYear as jest.Mock;
const followingMock = fiscalCalendar.followingFiscalYear as jest.Mock;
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
 * for each lookup after the horizon's own (today's period, `current`); `days` is the company's
 * horizon setting. `held` lists the lock each lookup of a period asked for, inside the posting's
 * transaction.
 */
function managerFor(options: {
  days?: number | null;
  /** The end of the period a close on this transaction is closing (`app.closing_through`). */
  closing?: string | null;
  current?: AccountingPeriod | null;
  periods?: Array<AccountingPeriod | null>;
}) {
  const periods = [...(options.periods ?? [])];
  const held: unknown[] = [];
  const findOne = jest.fn(async (entity: { name: string }, { where, lock }: { where: { startDate: { value: string } }; lock?: unknown }) => {
    if (entity === AccountingPeriod) {
      held.push(lock);
      if (where.startDate.value === today && options.current !== undefined) return options.current;
      return periods.length ? periods.shift() : null;
    }
    if (entity.name === 'Organization') return { country: null, timezone: null };
    if (entity.name === 'OrganizationSettings') return { maxFuturePostingDays: options.days === undefined ? 31 : options.days };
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
  beforeEach(() => {
    openMock.mockReset();
    followingMock.mockReset().mockResolvedValue(null);
  });

  it('returns the covering period and creates nothing when one exists', async () => {
    const period = openPeriod('Now');
    const { manager } = managerFor({ current: period, periods: [period] });

    await expect(resolvePostingPeriod(manager, ORG, addDays(today, 2))).resolves.toBe(period);
    expect(openMock).not.toHaveBeenCalled();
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

  it('refuses, as unprocessable, a date no period covers when no year follows', async () => {
    const { manager } = managerFor({ current: null, periods: [null] });

    await expect(resolvePostingPeriod(manager, ORG, today)).rejects.toMatchObject({
      messageKey: 'accounting.transaction_date_p1_does_not_fall',
      status: 422,
    });
    expect(openMock).not.toHaveBeenCalled();
  });

  describe('a date in the year after the last one', () => {
    const date = addDays(today, 60);
    beforeEach(() => followingMock.mockResolvedValue({ startDate: addDays(today, 30), endDate: addDays(today, 395), months: 12 }));

    it('opens that year when the posting asks for it, and resolves the new period', async () => {
      const period = openPeriod('Materialised', date);
      const { manager } = managerFor({ days: 366, current: null, periods: [null, period] });

      await expect(resolvePostingPeriod(manager, ORG, date, undefined, { openNextYear: true })).resolves.toBe(period);
      expect(openMock).toHaveBeenCalledWith(manager, ORG);
    });

    it('refuses it, and opens nothing, when it does not', async () => {
      const { manager } = managerFor({ days: 366, current: null, periods: [null] });
      await expect(resolvePostingPeriod(manager, ORG, date)).rejects.toMatchObject({
        messageKey: 'accounting.transaction_date_p1_does_not_fall',
      });
      expect(openMock).not.toHaveBeenCalled();
    });

    it('a check admits it without opening or locking anything: the request may still be refused (C-07)', async () => {
      const { manager, held } = managerFor({ days: 366, current: null, periods: [null] });
      await expect(checkPostingPeriod(manager, ORG, date)).resolves.toBeNull();
      expect(openMock).not.toHaveBeenCalled();
      expect(held).not.toContainEqual({ mode: 'pessimistic_read' });
    });
  });

  it('opens no year that is not the next one: 2016 typed for 2026 is refused (C-07)', async () => {
    followingMock.mockResolvedValue({ startDate: addDays(today, 30), endDate: addDays(today, 395), months: 12 });
    const mistyped = `${Number(today.slice(0, 4)) - 10}${today.slice(4)}`;
    const { manager } = managerFor({ days: 366, current: null, periods: [null] });

    await expect(resolvePostingPeriod(manager, ORG, mistyped, undefined, { openNextYear: true })).rejects.toMatchObject({
      messageKey: 'accounting.transaction_date_p1_does_not_fall',
    });
    expect(openMock).not.toHaveBeenCalled();
  });

  it('refuses a date past the horizon before any year can open for it (FIN-JE-02)', async () => {
    // The default horizon: thirty-one days. A year mistyped by one is far past it.
    const current = openPeriod('Now', addDays(today, 10));
    const { manager } = managerFor({ current });
    const mistyped = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;

    await expect(resolvePostingPeriod(manager, ORG, mistyped, undefined, { openNextYear: true })).rejects.toMatchObject({
      messageKey: 'accounting.posting_date_beyond_horizon',
      status: 422,
      params: { date: mistyped, limit: addDays(today, 31), days: 31 },
    });
    expect(openMock).not.toHaveBeenCalled();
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
});
