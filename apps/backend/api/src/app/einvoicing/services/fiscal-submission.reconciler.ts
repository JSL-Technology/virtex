import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { ExclusiveJob } from '../../shared/scheduling/exclusive-job';
import { forEachTenant } from '../../shared/tenancy/tenant-job';
import { SchedulerLockService } from '../../shared/scheduler/scheduler-lock.service';
import { externalEffectAllowed, ExternalEffect } from '../../config/external-effects';
import { FiscalSubmissionService, foundAuthorityUnreachable } from './fiscal-submission.service';
import { FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import {
  fiscalBacklog,
  fiscalOldestPendingSeconds,
  fiscalReviewRequired,
  fiscalStaleOpenAttempts,
  fiscalSuspendedCompanies,
  UNSETTLED_STATUSES,
} from './fiscal-metrics';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
/** Documents read per query; a tenant with more due is read again in the same pass. */
const BATCH = 50;
/**
 * How long one pass may keep working before it leaves the rest to the next (audit 2026-12-13,
 * A-03). A pass that read fifty documents per company and stopped left a backlog of thousands
 * draining at fifty every five minutes; one that never stops overlaps the next firing. Just under
 * the five-minute slot.
 */
const PASS_BUDGET_MS = 4 * 60 * 1000 + 30 * 1000;
/** Companies reconciled at once: each on its own connection (see `forEachTenant`). */
export function reconcilerConcurrency(raw = process.env.FISCAL_RECONCILE_CONCURRENCY): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 16) : 4;
}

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
    const tallies: Tallies = { backlog: new Map(), oldest: new Map(), suspended: new Map(), review: new Map(), staleAttempts: new Map() };
    const deadline = Date.now() + PASS_BUDGET_MS;
    await this.schedulerLock.runOnce('fiscal-submissions', slot(5), () =>
      forEachTenant(
        this.dataSource,
        async (organizationId) => {
          await this.tally(organizationId, tallies);
          await this.reconcileTenant(organizationId, unreachable, deadline);
        },
        undefined,
        (id, error) => this.logger.error(`Fiscal reconciliation failed for organization ${id}: ${(error as Error).message}`),
        undefined,
        // Companies in parallel, bounded (A-03): one whose authority answers slowly no longer holds
        // back every company after it. Within a company, documents stay in order.
        { concurrency: reconcilerConcurrency() },
      ).then(() => this.publish(tallies)),
    );
  }

  /**
   * One company's due documents, batch after batch until none is due or the pass's time is spent.
   * Each document is claimed before it is worked on, so a document is never sent twice whatever
   * else runs at the same time.
   */
  async reconcileTenant(organizationId: string, unreachable: Set<string>, deadline = Date.now() + PASS_BUDGET_MS): Promise<void> {
    const announcedDown = new Map<string, boolean>();
    const suspended = new Map<string, boolean>();
    const seen = new Set<string>();
    while (Date.now() < deadline) {
      const due = (await this.submissions.findDue(organizationId, BATCH)).filter((row) => !seen.has(row.id));
      if (due.length === 0) return;
      for (const row of due) {
        seen.add(row.id);
        if (Date.now() >= deadline || unreachable.has(row.countryCode)) return;
        // The authority's own status channel said it is down: keep the queue, spend no retries
        // (Estándares de Comportamiento, §5.1–5.3). Unknown is not down.
        if (!announcedDown.has(row.countryCode)) {
          announcedDown.set(row.countryCode, await this.submissions.authorityAnnouncedDown(organizationId, row.countryCode));
        }
        if (announcedDown.get(row.countryCode)) continue;
        // The authority refused this company's credentials: nothing is sent, nothing is asked, and
        // no attempt is spent, until someone fixes them (audit 2026-12-13, F-02).
        if (!suspended.has(row.countryCode)) {
          suspended.set(row.countryCode, Boolean(await this.submissions.authoritySuspension(organizationId, row.countryCode)));
        }
        if (suspended.get(row.countryCode)) continue;
        try {
          const after =
            row.status === FiscalSubmissionStatus.SENT
              ? await this.submissions.poll(row.id, organizationId)
              : await this.submissions.processSubmission(row.id, organizationId);
          if (foundAuthorityUnreachable(after)) {
            unreachable.add(row.countryCode);
            this.logger.warn(`${row.countryCode}: authority unreachable; the rest of this pass waits for the next one`);
            return;
          }
          // The attempt found the credentials refused: the rest of the company's documents wait.
          if (after?.status === FiscalSubmissionStatus.NOT_CONFIGURED || after?.status === FiscalSubmissionStatus.SENT) {
            if (await this.submissions.authoritySuspension(organizationId, row.countryCode)) suspended.set(row.countryCode, true);
          }
        } catch (error) {
          this.logger.warn(`Fiscal submission ${row.id} could not be reconciled: ${(error as Error).message}`);
        }
      }
      // Every document due was skipped (announced down, suspended): reading again finds the same.
      if (due.length < BATCH) return;
    }
  }

  /** What this tenant has not settled with its authority, counted before this pass works on it. */
  private async tally(organizationId: string, tallies: Tallies): Promise<void> {
    const { backlog, oldest } = tallies;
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
    const review: Array<{ country_code: string; n: number }> = await this.dataSource.query(
      `SELECT country_code, count(*)::int AS n FROM fiscal_submissions
        WHERE organization_id = $1 AND review_required_at IS NOT NULL GROUP BY country_code`,
      [organizationId],
    );
    for (const row of review) tallies.review.set(row.country_code, (tallies.review.get(row.country_code) ?? 0) + row.n);
    const stale: Array<{ country_code: string; n: number }> = await this.dataSource.query(
      `SELECT s.country_code, count(*)::int AS n
         FROM fiscal_submission_attempts a JOIN fiscal_submissions s ON s.id = a.submission_id
        WHERE a.organization_id = $1 AND a.finished_at IS NULL AND a.started_at < now() - interval '15 minutes'
        GROUP BY s.country_code`,
      [organizationId],
    );
    for (const row of stale) tallies.staleAttempts.set(row.country_code, (tallies.staleAttempts.get(row.country_code) ?? 0) + row.n);
    const suspended: Array<{ country_code: string; environment: string }> = await this.dataSource.query(
      `SELECT country_code, authority_suspended_environment AS environment FROM fiscal_regime_settings
        WHERE organization_id = $1 AND authority_suspended_at IS NOT NULL`,
      [organizationId],
    );
    for (const row of suspended) {
      const key = `${row.country_code}|${row.environment}`;
      tallies.suspended.set(key, (tallies.suspended.get(key) ?? 0) + 1);
    }
  }

  private publish({ backlog, oldest, suspended, review, staleAttempts }: Tallies): void {
    fiscalStaleOpenAttempts.reset();
    for (const [country, n] of staleAttempts) fiscalStaleOpenAttempts.set({ country }, n);
    fiscalSuspendedCompanies.reset();
    for (const [key, n] of suspended) {
      const [country, environment] = key.split('|');
      fiscalSuspendedCompanies.set({ country, environment }, n);
    }
    fiscalReviewRequired.reset();
    for (const [country, n] of review) fiscalReviewRequired.set({ country }, n);
    fiscalBacklog.reset();
    for (const [key, n] of backlog) {
      const [country, status] = key.split('|');
      fiscalBacklog.set({ country, status }, n);
    }
    fiscalOldestPendingSeconds.reset();
    for (const [country, age] of oldest) fiscalOldestPendingSeconds.set({ country }, Math.round(age));
  }
}

interface Tallies {
  backlog: Map<string, number>;
  oldest: Map<string, number>;
  suspended: Map<string, number>;
  review: Map<string, number>;
  staleAttempts: Map<string, number>;
}

function slot(minutes: number): string {
  const size = minutes * 60 * 1000;
  return new Date(Math.floor(Date.now() / size) * size).toISOString();
}
