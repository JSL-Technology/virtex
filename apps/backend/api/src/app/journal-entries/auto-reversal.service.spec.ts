import { AutoReversalService } from './auto-reversal.service';
import { JournalEntry } from './entities/journal-entry.entity';
import { AccountingPeriod } from '../accounting/entities/accounting-period.entity';

/**
 * F-45. The job took the month from the UTC calendar: at 04:00 UTC on the 1st, a company in Mexico
 * City was still on the last evening of the month, and its accruals were reversed into a day it had
 * not reached. Each company reverses into its own month.
 *
 * The database is replaced at its seams: what is under test is which month the job asks for.
 */
describe('AutoReversalService', () => {
  afterEach(() => jest.useRealTimers());

  function job(timezone: string) {
    const asked: {
      periodEndingOn?: unknown;
      entriesBefore?: unknown;
      runKeys: string[];
    } = { runKeys: [] };
    const manager = {
      // The company, read by id: the one row this job reads through the manager.
      findOne: jest.fn(
        async (_entity: unknown, { where }: { where: { id: string } }) =>
          where.id === 'org-1' ? { id: 'org-1', timezone } : null,
      ),
    };
    const periods = {
      manager,
      find: jest.fn(async ({ where }: { where: { endDate: unknown } }) => {
        asked.periodEndingOn = where.endDate;
        return [{ organizationId: 'org-1' }];
      }),
    };
    const entries = {
      find: jest.fn(
        async ({ where }: { where: { date: { value: unknown } } }) => {
          asked.entriesBefore = where.date.value;
          return [];
        },
      ),
    };
    const db = {
      forEachTenant: jest.fn(
        async (work: (organizationId: string) => Promise<void>) =>
          work('org-1'),
      ),
      getRepository: (entity: unknown) =>
        entity === AccountingPeriod
          ? periods
          : entity === JournalEntry
            ? entries
            : undefined,
    };
    const lock = {
      runOnce: jest.fn(
        async (_job: string, key: string, work: () => Promise<void>) => {
          asked.runKeys.push(key);
          await work();
          return true;
        },
      ),
    };
    const service = new AutoReversalService(
      db as never,
      {} as never,
      lock as never,
      {} as never,
    );
    return { service, asked };
  }

  /** Only the clock is frozen: the job awaits promises, not timers. */
  function at(instant: string): void {
    jest.useFakeTimers({
      now: Date.parse(instant),
      doNotFake: [
        'nextTick',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
        'queueMicrotask',
        'hrtime',
        'performance',
      ],
    });
  }

  it("reverses into the company's month, not the UTC one", async () => {
    // 04:00 UTC on 1 February is 22:00 on 31 January in Mexico City: January has not ended there.
    at('2027-02-01T04:00:00Z');
    const { service, asked } = job('America/Mexico_City');

    await service.handleCron();

    expect(asked.periodEndingOn).toBe('2026-12-31');
    expect(asked.entriesBefore).toBe('2027-01-01');
    expect(asked.runKeys).toEqual(['org-1:2026-12']);
  });

  it('reverses the month just ended once the company is in the next one', async () => {
    at('2027-02-01T12:00:00Z');
    const { service, asked } = job('America/Mexico_City');

    await service.handleCron();

    expect(asked.periodEndingOn).toBe('2027-01-31');
    expect(asked.entriesBefore).toBe('2027-02-01');
    expect(asked.runKeys).toEqual(['org-1:2027-01']);
  });

  it('runs at noon UTC on the first, when the month has ended everywhere', () => {
    const cron = Reflect.getMetadata(
      'SCHEDULE_CRON_OPTIONS',
      AutoReversalService.prototype.handleCron,
    );
    expect(cron?.cronTime).toBe('0 12 1 * *');
  });
});
