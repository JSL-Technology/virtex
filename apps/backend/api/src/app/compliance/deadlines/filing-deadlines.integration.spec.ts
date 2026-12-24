import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource, EntityManager } from 'typeorm';
import { createTestOrganization, deleteTestOrganizations, describeWithDb, openTestDataSource } from '../../common/database/testing/integration-db';
import { grantTestSubscription } from '../../common/database/testing/subscriptions';
import type { ChangeAuditPort, TransactionalChange } from '../../contracts/audit/access-audit.contract';
import { DeadlinesToMeetRegistry } from '../../contracts/filing-deadlines/filing-deadlines.contract';
import { FILING_DEADLINES_NEAR, type FilingDeadlinesNearEvent } from '../../contracts/filing-deadlines/filing-deadlines.events';
import { SchedulerLockService } from '../../shared/scheduler/scheduler-lock.service';
import { FiscalReportFiling } from '../entities/fiscal-report-filing.entity';
import { FiscalReportFilingsService } from '../fiscal-report-filings.service';
import type { ReturnsService } from '../returns/returns.service';
import { FilingDeadlineReminders } from './filing-deadline-reminders.service';
import { FilingDeadlinesService } from './filing-deadlines.service';

jest.setTimeout(60_000);

/** 2026-12-14 at noon in Santo Domingo: the day before the 606 of November is due. */
const MONDAY = new Date('2026-12-14T16:00:00Z');

describeWithDb('A company\'s filing deadlines', () => {
  let ds: DataSource;
  let service: FilingDeadlinesService;
  let reminders: FilingDeadlineReminders;
  let audited: TransactionalChange[];
  let told: FilingDeadlinesNearEvent[];
  let ana: string;
  let company: string;

  beforeAll(async () => {
    ds = await openTestDataSource();
    [{ id: ana }] = await ds.query(`INSERT INTO users ("firstName", "lastName", email) VALUES ('QA-Ana', 'Plazos', $1) RETURNING id`, [`qa-plazos-${Date.now()}@example.com`]);
    const events = new EventEmitter2();
    events.on(FILING_DEADLINES_NEAR, (event) => told.push(event));
    const audit = { recordChangesWithin: async (_manager: EntityManager, changes: TransactionalChange[]) => void audited.push(...changes) } as unknown as ChangeAuditPort;
    const returns = { available: async () => [{ code: '608', dispensation: { messageKey: 'qa', basis: 'QA' } }] } as unknown as ReturnsService;
    service = new FilingDeadlinesService(ds, new FiscalReportFilingsService(ds.getRepository(FiscalReportFiling)), returns, audit, new DeadlinesToMeetRegistry());
    reminders = new FilingDeadlineReminders(ds, service, events, new SchedulerLockService(ds));
  });

  beforeEach(async () => {
    jest.useFakeTimers({ now: MONDAY, doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'performance', 'hrtime'] });
    audited = [];
    told = [];
    company = await createTestOrganization(ds, 'QA-plazos');
    await ds.query(`UPDATE organizations SET country = 'DO', tax_id = '199000001', created_at = '2026-01-10' WHERE id = $1`, [company]);
  });

  afterEach(async () => {
    jest.useRealTimers();
    await ds.query(`DELETE FROM scheduled_job_runs WHERE run_key LIKE $1`, [`${company}:%`]);
    await deleteTestOrganizations(ds, company);
  });

  afterAll(async () => {
    await ds.query(`DELETE FROM users WHERE id = $1`, [ana]);
    await ds.destroy();
  });

  const inDecember = async () => (await service.calendar(company, '2026-12-01', '2026-12-31')).deadlines;
  const statusOf = async (code: string) => (await inDecember()).find(({ obligation }) => obligation === code)?.status;

  it('dates every return of the company by its own rule, on its own clock', async () => {
    const calendar = await service.calendar(company, '2026-12-01', '2026-12-31');
    expect(calendar).toMatchObject({ maintained: true, today: '2026-12-14', reminderDays: [7, 1, 0] });
    const due = Object.fromEntries(calendar.deadlines.map(({ obligation, dueOn }) => [obligation, dueOn]));
    // No employees: neither the TSS nor the IR-3. The 20th is a Sunday, so the IT-1 waits for Monday.
    expect(due).toEqual({ 'IR-17': '2026-12-10', '606': '2026-12-15', '607': '2026-12-15', '608': '2026-12-15', 'IT-1': '2026-12-21' });
    expect(await statusOf('IR-17')).toBe('OVERDUE');
    expect(await statusOf('608')).toBe('DISPENSED');
    expect(calendar.obligations.find(({ code }) => code === '609')).toMatchObject({ applies: null, answered: false });
  });

  it('asks for the payroll returns once somebody is on the payroll', async () => {
    await ds.query(`INSERT INTO employees (organization_id, first_name, last_name, email, employment_status) VALUES ($1, 'QA', 'QA', 'qa@example.com', 'ACTIVE')`, [company]);
    expect((await inDecember()).map(({ obligation }) => obligation)).toEqual(expect.arrayContaining(['TSS', 'IR-3']));
  });

  it('takes the company\'s own answer over its market\'s, and gives it back', async () => {
    await service.decide(company, '609', true, ana);
    await service.decide(company, 'IR-17', false, ana);
    expect((await inDecember()).map(({ obligation }) => obligation)).toEqual(expect.arrayContaining(['609']));
    expect(await statusOf('IR-17')).toBeUndefined();
    await service.decide(company, 'IR-17', null, ana);
    expect(await statusOf('IR-17')).toBe('OVERDUE');
    expect(audited.map(({ entity, entityId, action }) => [entity, entityId, action])).toEqual([
      ['filing_obligation_choices', '609', 'CREATE'],
      ['filing_obligation_choices', 'IR-17', 'CREATE'],
      ['filing_obligation_choices', 'IR-17', 'DELETE'],
    ]);
    await expect(service.decide(company, 'IVA', true, ana)).rejects.toMatchObject({ messageKey: 'compliance.deadlines.obligation_not_found' });
  });

  it('remembers what was filed on the authority\'s site, with its day and acknowledgement', async () => {
    await service.markFiled(company, 'IT-1', '2026-11', { filedOn: '2026-12-14', reference: 'QA-77' }, ana);
    expect((await inDecember()).find(({ obligation }) => obligation === 'IT-1')).toMatchObject({ status: 'FILED', filed: { on: '2026-12-14', reference: 'QA-77', withFile: false } });
    await service.unmark(company, 'IT-1', '2026-11', ana);
    expect(await statusOf('IT-1')).toBe('PENDING');

    const marking = (period: string, filedOn: string) => service.markFiled(company, 'IT-1', period, { filedOn, reference: null }, ana);
    await expect(marking('2026-11', '2026-12-15')).rejects.toMatchObject({ messageKey: 'compliance.deadlines.filed_in_the_future' });
    await expect(marking('2026-11', '2026-10-01')).rejects.toMatchObject({ messageKey: 'compliance.deadlines.filed_before_period' });
    await expect(marking('2026-Q4', '2026-12-14')).rejects.toMatchObject({ messageKey: 'compliance.deadlines.period_not_valid' });
    await expect(service.unmark(company, 'IT-1', '2026-11', ana)).rejects.toMatchObject({ messageKey: 'compliance.deadlines.not_marked' });
  });

  it('reads the acknowledgement kept on the file the product made', async () => {
    await ds.query(
      `INSERT INTO fiscal_report_filings (organization_id, kind, year, month, status, record_count, last_hash, last_generated_at, last_generated_by_user_id, submitted_at, submission_reference)
       VALUES ($1, '606', 2026, 11, 'SUBMITTED', 3, $2, now(), $3, '2026-12-13T02:00:00Z', 'QA-ACUSE')`,
      [company, 'a'.repeat(64), ana],
    );
    // 02:00 UTC on the 13th is still the 12th for the company.
    expect((await inDecember()).find(({ obligation }) => obligation === '606')).toMatchObject({ status: 'FILED', filed: { on: '2026-12-12', reference: 'QA-ACUSE', withFile: true } });
  });

  it('says so in a market whose deadlines the platform does not keep', async () => {
    await ds.query(`UPDATE organizations SET country = 'VE' WHERE id = $1`, [company]);
    expect(await service.calendar(company, '2026-12-01', '2026-12-31')).toMatchObject({ maintained: false, deadlines: [], obligations: [] });
  });

  it('reminds of each return once per reminder, together by day, and of nothing twice', async () => {
    expect(await reminders.remind(company)).toBe(3);
    expect(told.map(({ dueOn, daysLeft, deadlines }) => [dueOn, daysLeft, deadlines.map(({ code }) => code)])).toEqual([
      ['2026-12-15', 1, ['606', '607']],
      ['2026-12-21', 7, ['IT-1']],
    ]);
    expect(await reminders.remind(company)).toBe(0);

    // The day itself: the 606 was filed meanwhile, the 607 was not, and the IT-1 is still at its week's.
    // Now that the company says what it files, it is also told of the IR-17 that passed.
    await service.markFiled(company, '606', '2026-11', { filedOn: '2026-12-14', reference: null }, ana);
    jest.setSystemTime(new Date('2026-12-15T16:00:00Z'));
    told = [];
    expect(await reminders.remind(company)).toBe(2);
    expect(told).toMatchObject([
      { dueOn: '2026-12-10', daysLeft: -5, deadlines: [{ code: 'IR-17' }] },
      { dueOn: '2026-12-15', daysLeft: 0, deadlines: [{ code: '607' }] },
    ]);
  });

  it('tells of a deadline that passed only to a company that records what it files', async () => {
    expect(await reminders.remind(company)).toBe(3);
    expect(told.some(({ daysLeft }) => daysLeft < 0)).toBe(false);
    await service.markFiled(company, 'IT-1', '2026-10', { filedOn: '2026-11-20', reference: null }, ana);
    told = [];
    expect(await reminders.remind(company)).toBe(1);
    expect(told[0]).toMatchObject({ dueOn: '2026-12-10', daysLeft: -4, deadlines: [{ code: 'IR-17' }] });
  });

  it('sends nothing to a company that asked for no reminders', async () => {
    await service.remindOn(company, [], ana);
    expect(await reminders.remind(company)).toBe(0);
    await service.remindOn(company, [0, 15, 15], ana);
    expect(await service.reminderDays(company)).toEqual([15, 0]);
  });

  it('runs once a day per company, after eight on its own clock', async () => {
    await grantTestSubscription(ds, company);
    await reminders.runDue(new Date('2026-12-14T11:59:00Z'));
    expect(told.filter(({ organizationId }) => organizationId === company)).toEqual([]);
    await reminders.runDue(new Date('2026-12-14T12:12:00Z'));
    expect(told.filter(({ organizationId }) => organizationId === company)).toHaveLength(2);
    await ds.query(`DELETE FROM filing_deadline_notices WHERE organization_id = $1`, [company]);
    await reminders.runDue(new Date('2026-12-14T13:12:00Z'));
    expect(told.filter(({ organizationId }) => organizationId === company)).toHaveLength(2);
  });
});
