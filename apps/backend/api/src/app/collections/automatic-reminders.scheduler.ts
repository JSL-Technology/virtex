import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { ExclusiveJob } from '../shared/scheduling/exclusive-job';
import { SchedulerLockService } from '../shared/scheduler/scheduler-lock.service';
import { forEachTenant } from '../shared/tenancy/tenant-job';
import { type CompanyDue, companiesDueAt } from '../saas/contracts/company-mornings.contract';
import { AutomaticRemindersService } from './automatic-reminders.service';

const JOB = 'collections-automatic-reminders';
/** Reminders leave at the first run after this hour on the company's own clock. */
export const REMINDER_SEND_HOUR = 9;

/**
 * When the payment reminders go out: once a day per company, in its morning.
 *
 * A single daily time in UTC is the morning of one part of the world and the night of another, and a
 * company's customers read e-mail on the company's clock. So the job runs every hour and acts, for
 * each company in service, at the first run after {@link REMINDER_SEND_HOUR} in its own time zone;
 * the claim (`scheduled_job_runs`, keyed by company and local date) makes that once a day whichever
 * replica runs it, and a failed run releases the claim so the next hour retries.
 */
@Injectable()
export class AutomaticRemindersScheduler {
  private readonly logger = new Logger(AutomaticRemindersScheduler.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly reminders: AutomaticRemindersService,
    private readonly schedulerLock: SchedulerLockService,
  ) {}

  @Cron('7 * * * *', { name: JOB })
  @ExclusiveJob()
  async handleCron(): Promise<void> {
    await this.runDue(new Date());
  }

  /** Run every company that is due at `at`, each in its own tenant context. */
  async runDue(at: Date): Promise<void> {
    const due = await this.companiesDue(at);
    // `forEachTenant` reads an empty list as «every company»: nothing due is nothing to run.
    if (due.length === 0) return;
    const todayOf = new Map(due.map((company) => [company.organizationId, company.today]));
    await forEachTenant(
      this.dataSource,
      async (organizationId) => {
        await this.runCompany(organizationId, todayOf.get(organizationId) as string);
      },
      due.map((company) => company.organizationId),
    );
  }

  /**
   * One company's reminders for its date `today`, claimed so that it happens once that day.
   * Returns whether this call ran them; a failure is logged and releases the claim.
   */
  async runCompany(organizationId: string, today: string): Promise<boolean> {
    return this.schedulerLock
      .runOnce(JOB, `${organizationId}:${today}`, async () => {
        await this.reminders.run(organizationId, today);
      })
      .catch((error) => {
        this.logger.error(`Recordatorios automáticos de ${organizationId} fallaron: ${(error as Error).message}`);
        return false;
      });
  }

  /** Companies in service whose clock has passed the sending hour and whose run for their date has not happened. */
  companiesDue(at: Date): Promise<CompanyDue[]> {
    return companiesDueAt(this.dataSource, JOB, REMINDER_SEND_HOUR, at);
  }
}
