import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { ChangeAuditPort } from '../contracts/audit/access-audit.contract';
import { isLocalizedError } from '../i18n/localized.exception';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { ExclusiveJob } from '../shared/scheduling/exclusive-job';
import { forEachTenant } from '../shared/tenancy/tenant-job';
import { JournalEntriesService } from './journal-entries.service';

/** The event an accrual's history records when its reversal was refused, with the reason. */
export const ACCRUAL_REVERSAL_FAILED = 'accrual-reversal-failed';

/**
 * Reverses the accruals that are due: every entry marked `reversesNextPeriod` whose following month
 * has begun and that is still standing (C-34).
 *
 * It was written to run once a month and registered nowhere, so no accrual was ever reversed. Run once
 * a month it would still have lost the month in which the server was down on the 1st; run only over the
 * periods still open, as it was, an accrual whose month had been closed early would never have been
 * reversed. It runs every day and takes everything that is due, whatever day it fell on.
 *
 * One that cannot be reversed — a reconciled line, a locked account — stays due: it is tried again the
 * next day, it is on the closing checklist, and why it failed is on its history.
 */
@Injectable()
export class AutoReversalService {
  private readonly logger = new Logger(AutoReversalService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly journalEntriesService: JournalEntriesService,
    private readonly audit: ChangeAuditPort,
  ) {}

  @Cron('20 4 * * *', { name: 'auto-reversals' })
  @ExclusiveJob()
  async handleCron(): Promise<void> {
    await forEachTenant(this.dataSource, (organizationId) => this.reverseDue(organizationId).then(() => undefined));
  }

  /** Reverse what is due for one company, in its own context. Returns how many were reversed. */
  async reverseDue(organizationId: string): Promise<number> {
    const today = await organizationToday(this.dataSource.manager, organizationId);
    const due = await dueAccruals(this.dataSource, organizationId, today);
    let reversed = 0;
    for (const accrual of due) {
      try {
        await this.journalEntriesService.createReversalEntry(accrual.id, organizationId, { actorUserId: null });
        reversed += 1;
      } catch (error) {
        // One that cannot be reversed must not stop the others.
        this.logger.warn(`Accrual ${accrual.entryNumber ?? accrual.id} not reversed: ${(error as Error).message}`);
        await this.recordFailure(organizationId, accrual.id, error);
      }
    }
    if (reversed > 0) this.logger.log(`${reversed} accrual(s) reversed (company ${organizationId}).`);
    return reversed;
  }

  /** On the entry's history, once per reason: the same failure every night is one fact. */
  private async recordFailure(organizationId: string, entryId: string, error: unknown): Promise<void> {
    const reason = isLocalizedError(error)
      ? { messageKey: error.messageKey, params: error.params ?? {} }
      : { messageKey: 'errors.unexpected', params: {} };
    const [last] = await this.dataSource.query(
      `SELECT "new_value"->'reason'->>'messageKey' AS key FROM "audit_logs"
        WHERE "organization_id" = $1 AND "entity" = 'journal_entries' AND "entity_id" = $2 AND "new_value"->>'event' = $3
        ORDER BY "created_at" DESC LIMIT 1`,
      [organizationId, entryId, ACCRUAL_REVERSAL_FAILED],
    );
    if (last?.key === reason.messageKey) return;
    await this.audit.recordChangesWithin(this.dataSource.manager, [
      {
        userId: null,
        organizationId,
        entity: 'journal_entries',
        entityId: entryId,
        action: 'UPDATE',
        before: null,
        after: { event: ACCRUAL_REVERSAL_FAILED, reason },
      },
    ]);
  }
}

/** The accruals whose reversal date has arrived by `today` and that nobody has reversed. */
export async function dueAccruals(
  source: { query(sql: string, parameters: unknown[]): Promise<unknown> },
  organizationId: string,
  today: string,
): Promise<Array<{ id: string; entryNumber: string | null }>> {
  return (await source.query(
    `SELECT "id", "entry_number" AS "entryNumber" FROM "journal_entries"
      WHERE "organization_id" = $1 AND "reverses_next_period" AND NOT "is_reversed" AND "status" = 'Posted'
        AND "reverses_entry_id" IS NULL
        AND (date_trunc('month', "date") + interval '1 month')::date <= $2::date
      ORDER BY "date", "entry_number"`,
    [organizationId, today],
  )) as Array<{ id: string; entryNumber: string | null }>;
}
