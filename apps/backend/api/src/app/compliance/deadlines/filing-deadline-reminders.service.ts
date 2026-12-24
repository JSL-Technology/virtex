import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { daysBetween } from '../../common/dates';
import type { DeadlineToMeet } from '../../contracts/filing-deadlines/filing-deadlines.contract';
import { FILING_DEADLINES_NEAR, type FilingDeadlinesNearEvent } from '../../contracts/filing-deadlines/filing-deadlines.events';
import { companiesDueAt } from '../../saas/contracts/company-mornings.contract';
import { SchedulerLockService } from '../../shared/scheduler/scheduler-lock.service';
import { ExclusiveJob } from '../../shared/scheduling/exclusive-job';
import { forEachTenant } from '../../shared/tenancy/tenant-job';
import { FilingDeadlineNotice } from '../entities/filing-deadline-notice.entity';
import { reminderAt } from './filing-calendar';
import { FilingDeadlinesService } from './filing-deadlines.service';

const JOB = 'filing-deadline-reminders';
/** Reminders go out at the first run after this hour on the company's own clock. */
const REMINDER_HOUR = 8;
const LANES = 4;

/**
 * Reminds each company, in its morning, of the returns it has not filed: on the days it chose, once
 * each, and once more when a deadline passes. A day this did not run is made up for the next one.
 */
@Injectable()
export class FilingDeadlineReminders {
  private readonly logger = new Logger(FilingDeadlineReminders.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly deadlines: FilingDeadlinesService,
    private readonly events: EventEmitter2,
    private readonly schedulerLock: SchedulerLockService,
  ) {}

  @Cron('12 * * * *', { name: JOB })
  @ExclusiveJob()
  async handleCron(): Promise<void> {
    await this.runDue(new Date());
  }

  async runDue(at: Date): Promise<void> {
    const due = await companiesDueAt(this.dataSource, JOB, REMINDER_HOUR, at);
    // `forEachTenant` reads an empty list as «every company»: nothing due is nothing to run.
    if (due.length === 0) return;
    const todayOf = new Map(due.map((company) => [company.organizationId, company.today]));
    await forEachTenant(
      this.dataSource,
      async (organizationId) => {
        await this.schedulerLock.runOnce(JOB, `${organizationId}:${todayOf.get(organizationId)}`, async () => {
          await this.remind(organizationId);
        });
      },
      due.map((company) => company.organizationId),
      (organizationId, error) => this.logger.error({ event: 'filing_reminders_failed', organizationId, error: (error as Error).message }),
      undefined,
      { concurrency: LANES },
    );
  }

  /** In the company's own context. Returns how many returns it was reminded of. */
  async remind(organizationId: string): Promise<number> {
    const reminderDays = await this.deadlines.reminderDays(organizationId);
    if (reminderDays.length === 0) return 0;
    const { today, deadlines } = await this.deadlines.toMeet(organizationId, Math.max(...reminderDays));

    const told: DeadlineToMeet[] = [];
    for (const deadline of deadlines) {
      const daysBefore = reminderAt(deadline.dueOn, today, reminderDays);
      if (daysBefore === null) continue;
      const sent = await this.dataSource
        .createQueryBuilder()
        .insert()
        .into(FilingDeadlineNotice)
        .values({ organizationId, obligation: deadline.code, period: deadline.period, daysBefore, dueOn: deadline.dueOn, sentAt: new Date() })
        .orIgnore()
        .returning('obligation')
        .execute();
      if ((sent.raw as unknown[]).length > 0) told.push(deadline);
    }
    for (const dueOn of new Set(told.map((deadline) => deadline.dueOn))) {
      this.events.emit(FILING_DEADLINES_NEAR, {
        organizationId,
        dueOn,
        daysLeft: daysBetween(today, dueOn),
        deadlines: told.filter((deadline) => deadline.dueOn === dueOn),
      } satisfies FilingDeadlinesNearEvent);
    }
    return told.length;
  }
}
