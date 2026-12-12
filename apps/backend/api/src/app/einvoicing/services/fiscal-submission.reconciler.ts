import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { ExclusiveJob } from '../../shared/scheduling/exclusive-job';
import { forEachTenant } from '../../shared/tenancy/tenant-job';
import { SchedulerLockService } from '../../shared/scheduler/scheduler-lock.service';
import { externalEffectAllowed, ExternalEffect } from '../../config/external-effects';
import { FiscalSubmissionService, foundAuthorityUnreachable } from './fiscal-submission.service';
import { FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import { fiscalBacklog, fiscalOldestPendingSeconds, UNSETTLED_STATUSES } from './fiscal-metrics';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Transmits what the after-commit attempt did not, and asks for the verdicts still outstanding
 * (FAC-EINV-01). Each firing is claimed through `SchedulerLockService` for its five-minute slot,
 * and each submission through `FiscalSubmissionService.claim`, so neither several replicas nor an
 * overlapping manual retry can send a document twice.
 */
@Injectable()
export class FiscalSubmissionReconciler {
  private readonly logger = new Logger(FiscalSubmissionReconciler.name);

  constructor(
    private readonly submissions: FiscalSubmissionService,
    private readonly dataSource: DataSource,
    private readonly schedulerLock: SchedulerLockService,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  @ExclusiveJob()
  async reconcile(): Promise<void> {
    // With fiscal-authority calls disabled every attempt would end NOT_CONFIGURED: do not start.
    if (!externalEffectAllowed(ExternalEffect.FiscalAuthority)) return;
    await this.schedulerLock.pruneFinished('fiscal-submissions', ONE_DAY_MS);
    // An authority found unreachable is not called again in the same pass, for any tenant: every
    // tenant reaches it through this server, and the DGII asks for no bursts against a service that
    // is down (Estándares de Comportamiento Esperado en la Integración, §4 and §5.2). What waits is
    // due again at its own next attempt.
    const unreachable = new Set<string>();
    const backlog = new Map<string, number>();
    const oldest = new Map<string, number>();
    await this.schedulerLock.runOnce('fiscal-submissions', slot(5), () =>
      forEachTenant(
        this.dataSource,
        async (organizationId) => {
          await this.tally(organizationId, backlog, oldest);
          const announcedDown = new Map<string, boolean>();
          for (const due of await this.submissions.findDue(organizationId, 50)) {
            if (unreachable.has(due.countryCode)) break;
            // The authority's own status channel said it is down: keep the queue, spend no retries
            // (Estándares de Comportamiento, §5.1–5.3). Unknown is not down.
            if (!announcedDown.has(due.countryCode)) {
              announcedDown.set(due.countryCode, await this.submissions.authorityAnnouncedDown(organizationId, due.countryCode));
            }
            if (announcedDown.get(due.countryCode)) continue;
            try {
              const after =
                due.status === FiscalSubmissionStatus.SENT
                  ? await this.submissions.poll(due.id, organizationId)
                  : await this.submissions.processSubmission(due.id, organizationId);
              if (foundAuthorityUnreachable(after)) {
                unreachable.add(due.countryCode);
                this.logger.warn(`${due.countryCode}: authority unreachable; the rest of this pass waits for the next one`);
                break;
              }
            } catch (error) {
              this.logger.warn(`Fiscal submission ${due.id} could not be reconciled: ${(error as Error).message}`);
            }
          }
        },
        undefined,
        (id, error) => this.logger.error(`Fiscal reconciliation failed for organization ${id}: ${(error as Error).message}`),
      ).then(() => this.publish(backlog, oldest)),
    );
  }

  /** What this tenant has not settled with its authority, counted before this pass works on it. */
  private async tally(organizationId: string, backlog: Map<string, number>, oldest: Map<string, number>): Promise<void> {
    const rows: Array<{ country_code: string; status: string; n: number; oldest: Date | null }> = await this.dataSource.query(
      `SELECT country_code, status, count(*)::int AS n, min(created_at) AS oldest
         FROM fiscal_submissions
        WHERE organization_id = $1 AND status = ANY($2)
        GROUP BY country_code, status`,
      [organizationId, [...UNSETTLED_STATUSES]],
    );
    for (const row of rows) {
      const key = `${row.country_code}|${row.status}`;
      backlog.set(key, (backlog.get(key) ?? 0) + row.n);
      if (row.oldest && row.status !== 'SENT') {
        const age = (Date.now() - new Date(row.oldest).getTime()) / 1000;
        oldest.set(row.country_code, Math.max(oldest.get(row.country_code) ?? 0, age));
      }
    }
  }

  private publish(backlog: Map<string, number>, oldest: Map<string, number>): void {
    fiscalBacklog.reset();
    for (const [key, n] of backlog) {
      const [country, status] = key.split('|');
      fiscalBacklog.set({ country, status }, n);
    }
    fiscalOldestPendingSeconds.reset();
    for (const [country, age] of oldest) fiscalOldestPendingSeconds.set({ country }, Math.round(age));
  }
}

function slot(minutes: number): string {
  const size = minutes * 60 * 1000;
  return new Date(Math.floor(Date.now() / size) * size).toISOString();
}
