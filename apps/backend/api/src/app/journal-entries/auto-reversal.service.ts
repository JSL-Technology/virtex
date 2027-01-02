import { ExclusiveJob } from '../shared/scheduling/exclusive-job';
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { LessThan } from 'typeorm';
import { JournalEntry, JournalEntryStatus } from './entities/journal-entry.entity';
import { JournalEntriesService } from './journal-entries.service';
import {
  AccountingPeriod,
  PeriodStatus,
} from '../accounting/entities/accounting-period.entity';
import { SchedulerLockService } from '../shared/scheduler/scheduler-lock.service';
import { forEachTenant } from '../shared/tenancy/tenant-job';
import { AuditTrailService } from '../audit/audit.service';
import { ActionType } from '../audit/entities/audit-log.entity';
import { toIsoDate } from '../chart-of-accounts/account-balances.service';
import { previousDay, startOfMonthIso } from '../common/dates';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

/**
 * Reverses accruals flagged `reversesNextPeriod` on the first of the following month.
 *
 * ## Why the in-process flag is gone
 *
 * It was `private isJobRunning = false`. That is correct for exactly one process and silently wrong
 * for two: with a second replica, every accrual was reversed twice, and the duplicate looks like an
 * ordinary posting. The claim now lives in the database, keyed by tenant and period, so it holds
 * across replicas and across restarts.
 */
@Injectable()
export class AutoReversalService {
  private readonly logger = new Logger(AutoReversalService.name);

  constructor(
    private readonly db: TenantUnitOfWork,
    private readonly journalEntriesService: JournalEntriesService,
    private readonly schedulerLock: SchedulerLockService,
    /** Where a failed reversal is recorded, so it is queryable rather than only logged. */
    private readonly auditTrail: AuditTrailService,
  ) {}

  /**
   * Noon UTC on the first: the first moment the month has ended everywhere (at UTC−12 it is
   * midnight), as the monthly depreciation runs.
   *
   * It ran at 04:00 UTC and took the month from the UTC calendar (F-45). In Mexico City that is
   * 22:00 on the last day: the month's accruals were reversed into a day the company had not
   * reached, and one booked later that evening waited a whole month for its reversal. Each company
   * now reverses into its own month, the one its calendar is in.
   */
  @Cron('0 12 1 * *', { name: 'auto-reversals' })
  @ExclusiveJob()
  async handleCron(): Promise<void> {
    // Tenant by tenant, each in its own context: the periods live behind the row-level policies,
    // and a query with no tenant set returns none of them, so this job used to find nothing.
    await this.db.forEachTenant(async (organizationId) => {
      const periods = this.db.getRepository(AccountingPeriod);
      const firstOfThisMonth = startOfMonthIso(await organizationToday(periods.manager, organizationId));
      const lastOfPreviousMonth = previousDay(firstOfThisMonth);
      const periodLabel = lastOfPreviousMonth.slice(0, 7);
      const ended = await periods.find({
        where: {
          organizationId,
          endDate: lastOfPreviousMonth as unknown as Date,
          status: PeriodStatus.OPEN,
        },
      });

      for (const period of ended) {
        await this.schedulerLock
          .runOnce('auto-reversals', `${period.organizationId}:${periodLabel}`, () =>
            this.reverseAccrualsFor(period.organizationId, firstOfThisMonth),
          )
          .catch((error) => {
            this.logger.error(
              `Automatic reversals failed for ${period.organizationId}: ${(error as Error).message}`,
            );
          });
      }
    });
  }

  private async reverseAccrualsFor(
    organizationId: string,
    firstOfThisMonth: string,
  ): Promise<void> {
    const entriesToReverse = await this.db.getRepository(JournalEntry).find({
      where: {
        organizationId,
        reversesNextPeriod: true,
        isReversed: false,
        status: JournalEntryStatus.POSTED,
        date: LessThan(firstOfThisMonth as unknown as Date),
      },
    });

    if (entriesToReverse.length === 0) return;

    for (const entry of entriesToReverse) {
      try {
        await this.journalEntriesService.createReversalEntry(entry.id, organizationId, {
          actorUserId: null,
          systemReason: 'scheduled-accrual-reversal',
        });
        this.logger.log(`Asiento ${entry.entryNumber} revertido automáticamente.`);
      } catch (error) {
        // One accrual that cannot be reversed — a closed period, a reconciled line — must not stop
        // the rest. It is recorded per entry and the claim still completes, because retrying the
        // whole month would re-reverse the ones that succeeded.
        //
        // Recorded, not merely logged. An accrual left standing overstates the next period's
        // result by its own amount, and the log is read by nobody: the failure goes to the audit
        // trail, where it is queryable, and the entry keeps `reversesNextPeriod` set, which is
        // what puts it on the closing checklist of the period it is distorting.
        this.logger.error(
          `No se pudo revertir ${entry.entryNumber ?? entry.id}: ${(error as Error).message}`,
        );
        await this.auditTrail
          .record(
            // No user: the scheduler acted. `system_reason` on the payload says which process.
            null as unknown as string,
            'journal_entries',
            entry.id,
            ActionType.UPDATE,
            {
              event: 'accrual-reversal-failed',
              systemReason: 'scheduled-accrual-reversal',
              entryNumber: entry.entryNumber,
              date: toIsoDate(entry.date),
              reason: (error as Error).message,
            },
            undefined,
            undefined,
            organizationId,
          )
          .catch(() => undefined);
      }
    }
  }
}
