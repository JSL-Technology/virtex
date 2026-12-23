import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { ClusterGauges } from '../../shared/observability/cluster-gauges';
import { processIsEnding } from '../../shared/process/ending';
import { ExclusiveJob } from '../../shared/scheduling/exclusive-job';
import { forEachTenant } from '../../shared/tenancy/tenant-job';
import { SchedulerLockService } from '../../shared/scheduler/scheduler-lock.service';
import { externalEffectAllowed, ExternalEffect } from '../../config/external-effects';
import { DueCursor, FiscalSubmissionService, foundAuthorityUnreachable } from './fiscal-submission.service';
import { FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import { OwedBacklog, RECOVERY_PROBES, RecoveryGate } from './contingency-recovery';
import { UNSETTLED_STATUSES } from './fiscal-metrics';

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
    private readonly gauges: ClusterGauges,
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
   *
   * In queue order (R-09): the questions about documents already received first, then the documents
   * to send in the order they were issued, each market through its recovery gate
   * (`contingency-recovery.ts`): after an outage, the oldest few first, the rest once the authority
   * has decided on one of them, and then at a sustained pace.
   */
  async reconcileTenant(organizationId: string, unreachable: Set<string>, deadline = Date.now() + PASS_BUDGET_MS): Promise<void> {
    const availability = new Map<string, boolean | null>();
    const suspended = new Map<string, boolean>();
    const gates = new Map<string, RecoveryGate>();
    // The markets this pass is done with: announced down, suspended, unreachable, or every document
    // left waits behind an earlier one. Not read again.
    const done = new Set<string>();
    const seen = new Set<string>();
    const availabilityOf = async (country: string) => {
      if (!availability.has(country)) availability.set(country, await this.submissions.authorityAvailability(organizationId, country));
      return availability.get(country) ?? null;
    };

    // What is owed from an outage is made due first, as its mode says, before anything is read.
    for (const backlog of await this.submissions.owedBacklogs(organizationId)) {
      if (unreachable.has(backlog.countryCode)) continue;
      gates.set(backlog.countryCode, (await this.recoveryGate(organizationId, backlog, await availabilityOf(backlog.countryCode))).gate);
    }

    let cursor: DueCursor | undefined;
    while (Date.now() < deadline && !processIsEnding()) {
      const due = (await this.submissions.findDue(organizationId, BATCH, cursor, [...done])).filter((row) => !seen.has(row.id));
      if (due.length === 0) return;
      // Documents were made due behind the cursor's batch: the rest of it is read again, so they go
      // in their place rather than after it.
      let readAgain = false;
      for (const row of due) {
        seen.add(row.id);
        cursor = { poll: row.status === FiscalSubmissionStatus.SENT, queuedAt: row.queuedAt, id: row.id };
        if (Date.now() >= deadline || processIsEnding()) return;
        const country = row.countryCode;
        if (done.has(country)) continue;
        if (unreachable.has(country)) {
          done.add(country);
          continue;
        }
        // The authority's own status channel said it is down: keep the queue, spend no retries
        // (Estándares de Comportamiento, §5.1–5.3). Unknown is not down.
        if ((await availabilityOf(country)) === false) {
          done.add(country);
          continue;
        }
        // The authority refused this company's credentials: nothing is sent, nothing is asked, and
        // no attempt is spent, until someone fixes them (audit 2026-12-13, F-02).
        if (!suspended.has(country)) {
          suspended.set(country, Boolean(await this.submissions.authoritySuspension(organizationId, country)));
        }
        if (suspended.get(country)) {
          done.add(country);
          continue;
        }
        const gate = gates.get(country) ?? gates.set(country, new RecoveryGate(null)).get(country)!;
        const admission = gate.admits(row);
        if (admission !== 'go') {
          // Every document after this one is queued after it, and waits for the same reason.
          if (row.status !== FiscalSubmissionStatus.SENT) done.add(country);
          continue;
        }
        try {
          const poll = row.status === FiscalSubmissionStatus.SENT;
          const after = poll
            ? await this.submissions.poll(row.id, organizationId)
            : await this.submissions.processSubmission(row.id, organizationId, { inQueueOrder: true });
          if (!poll) gate.transmitted();
          if (foundAuthorityUnreachable(after)) {
            unreachable.add(country);
            done.add(country);
            this.logger.warn(`${country}: authority unreachable; the rest of this pass waits for the next one`);
            continue;
          }
          // The attempt found the credentials refused: the rest of the company's documents wait.
          if (after?.status === FiscalSubmissionStatus.NOT_CONFIGURED || after?.status === FiscalSubmissionStatus.SENT) {
            if (await this.submissions.authoritySuspension(organizationId, country)) {
              suspended.set(country, true);
              done.add(country);
              continue;
            }
          }
          // A verdict while probing may have ended the outage: the backlog is read again, and made
          // due if it did. What follows in this pass is queued after what was just made due.
          if (gate.mayHaveVerified(after)) {
            const [backlog] = await this.submissions.owedBacklogs(organizationId, country);
            const { armed } = await this.recoveryGate(organizationId, backlog ?? null, await availabilityOf(country), gate);
            if (armed > 0) {
              readAgain = true;
              break;
            }
          }
        } catch (error) {
          this.logger.warn(`Fiscal submission ${row.id} could not be reconciled: ${(error as Error).message}`);
        }
      }
      if (!readAgain && due.length < BATCH) return;
    }
  }

  /**
   * The gate for one market's queue, with what its mode calls for made due (R-09): draining, every
   * document owed; probing, with no probe awaiting a verdict and the authority's status channel
   * saying it is up, the oldest few. Probing otherwise, the oldest is tried at its own retry time.
   * `reuse` keeps the count of what this pass already sent, against its pace.
   */
  private async recoveryGate(
    organizationId: string,
    backlog: OwedBacklog | null,
    available: boolean | null,
    reuse?: RecoveryGate,
  ): Promise<{ gate: RecoveryGate; armed: number }> {
    const gate = (reuse ?? new RecoveryGate(null)).refreshed(backlog);
    if (!backlog || gate.mode === 'normal') return { gate, armed: 0 };
    const country = backlog.countryCode;
    const probing = gate.mode === 'probing';
    if (probing && (backlog.probesInFlight > 0 || available !== true)) return { gate, armed: 0 };
    const armed = await this.submissions.rearmOwed(organizationId, country, probing ? RECOVERY_PROBES : undefined);
    this.logger.log(
      probing
        ? `${country}: ${organizationId} owes ${backlog.owed} document(s) from an outage; the authority says it is up, the oldest ${armed} go first`
        : `${country}: ${organizationId} drains ${backlog.owed} document(s) owed from an outage, oldest first (${armed} made due)`,
    );
    if (armed === 0) return { gate, armed };
    const [reread] = await this.submissions.owedBacklogs(organizationId, country);
    return { gate: gate.refreshed(reread ?? null), armed };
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

  /** To every replica's `/metrics`, not only to this one's (`cluster-gauges.ts`). */
  private publish({ backlog, oldest, suspended, review, staleAttempts }: Tallies): Promise<void> {
    const byCountry = (counts: Map<string, number>) => [...counts].map(([country, value]) => ({ labels: { country }, value }));
    const byPair = (counts: Map<string, number>, second: string) =>
      [...counts].map(([key, value]) => {
        const [country, other] = key.split('|');
        return { labels: { country, [second]: other }, value };
      });
    return this.gauges.publish('fiscal-submissions', {
      fiscal_submissions_backlog: byPair(backlog, 'status'),
      fiscal_submissions_oldest_pending_seconds: byCountry(oldest).map((one) => ({ ...one, value: Math.round(one.value) })),
      fiscal_authority_suspended_companies: byPair(suspended, 'environment'),
      fiscal_submissions_review_required: byCountry(review),
      fiscal_submission_attempts_stale_open: byCountry(staleAttempts),
      fiscal_reconciliation_last_finished_timestamp_seconds: [{ labels: {}, value: Math.floor(Date.now() / 1000) }],
    });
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
