import { DataSource } from 'typeorm';
import { describeWithDb, openTestDataSource } from '../../common/database/testing/integration-db';
import { SchedulerLockService } from './scheduler-lock.service';

describeWithDb('a scheduled job runs once per firing', () => {
  const JOB = 'qa-scheduler-lock';
  let ds: DataSource;
  let lock: SchedulerLockService;
  let ran: number;
  const work = async () => {
    ran += 1;
  };

  beforeAll(async () => {
    ds = await openTestDataSource();
    lock = new SchedulerLockService(ds);
  });
  beforeEach(async () => {
    ran = 0;
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'] });
    await ds.query(`DELETE FROM "scheduled_job_runs" WHERE "job_name" = $1`, [JOB]);
  });
  afterEach(() => jest.useRealTimers());
  afterAll(async () => {
    await ds.query(`DELETE FROM "scheduled_job_runs" WHERE "job_name" = $1`, [JOB]);
    await ds.destroy();
  });

  it('a daily job, once a day whatever the hour, and again the next one', async () => {
    jest.setSystemTime(new Date('2026-12-27T03:00:00Z'));
    expect(await lock.runDaily(JOB, work)).toBe(true);
    jest.setSystemTime(new Date('2026-12-27T23:59:59Z'));
    expect(await lock.runDaily(JOB, work)).toBe(false);
    jest.setSystemTime(new Date('2026-12-28T00:00:00Z'));
    expect(await lock.runDaily(JOB, work)).toBe(true);
    expect(ran).toBe(2);
  });

  it('a job of every five minutes, once in each five', async () => {
    jest.setSystemTime(new Date('2026-12-27T10:00:02Z'));
    expect(await lock.runEvery(JOB, 5, work)).toBe(true);
    jest.setSystemTime(new Date('2026-12-27T10:04:59Z'));
    expect(await lock.runEvery(JOB, 5, work)).toBe(false);
    jest.setSystemTime(new Date('2026-12-27T10:05:00Z'));
    expect(await lock.runEvery(JOB, 5, work)).toBe(true);
    expect(ran).toBe(2);
  });

  it('a job that fails may be tried again the same day', async () => {
    await expect(lock.runDaily(JOB, () => Promise.reject(new Error('QA-')))).rejects.toThrow('QA-');
    expect(await lock.runDaily(JOB, work)).toBe(true);
  });
});
