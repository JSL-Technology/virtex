import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { In, LessThan, MoreThan, Repository } from 'typeorm';
import { AiModelRun, AiModelRunKind, AiModelRunTrigger } from '../entities/ai-model-run.entity';
import { ServiceUnavailableError } from '../../i18n/localized.exception';
import { InjectTenantRepository } from '../../shared/tenancy/tenant-unit-of-work';

/** The queue the Python engine (`apps/ai-engine`) consumes. */
export const AI_ENGINE_QUEUE = 'ai-engine';
/** Written by the engine's worker; see `apps/ai-engine/src/virtex_ai_engine/worker.py`. */
export const ENGINE_HEARTBEAT_KEY = 'virtex:ai-engine:heartbeat';

/** A run older than this that never finished died with its worker; it is marked failed, not waited on. */
const STALE_AFTER_MS = 6 * 60 * 60 * 1000;
/**
 * A run still QUEUED after this was never picked up: the engine is not consuming the queue. Waiting
 * six hours to say so left the screen reading «En cola» with a disabled «En curso…» for a day.
 */
const NOT_STARTED_AFTER_MS = 30 * 60 * 1000;

/** Why a run was given up on, as stored in `error`; the screen explains each in words. */
export const RUN_EXPIRED = 'expired: the engine did not finish this run';
export const RUN_NOT_STARTED = 'not_started: the engine did not pick this run up';

/** The payload of every engine job. The engine sets the tenant from `organizationId` before reading. */
export interface EngineJobData {
  organizationId: string;
  runId: string;
  kind: AiModelRunKind;
  params: Record<string, unknown>;
}

/** Defaults the engine reads from the run's `params`; documented in apps/ai-engine/README.md. */
export const FORECAST_DEFAULTS = {
  horizonDays: 90,
  serviceLevel: 0.95,
  historyDays: 730,
  /** Lead time assumed for a product with no receipts to measure one from. */
  defaultLeadTimeDays: 7,
  /** Days of cover above which stock counts as excess. */
  overstockCoverDays: 120,
} as const;

export const ANOMALY_DEFAULTS = {
  lookbackDays: 90,
} as const;

/** The cash-flow simulation; `openingCash` is added per run from the ledger (see CashflowService). */
export const CASHFLOW_DEFAULTS = {
  horizonDays: 90,
  paths: 2000,
  historyDays: 730,
  threshold: 0,
} as const;

const DEFAULTS: Record<AiModelRunKind, Record<string, unknown>> = {
  FORECAST: FORECAST_DEFAULTS,
  ANOMALY: ANOMALY_DEFAULTS,
  CASHFLOW: CASHFLOW_DEFAULTS,
  SCENARIO: CASHFLOW_DEFAULTS,
};

const JOB_NAMES: Record<AiModelRunKind, string> = {
  FORECAST: 'forecast',
  ANOMALY: 'anomalies',
  CASHFLOW: 'cashflow',
  SCENARIO: 'scenario',
};

/**
 * Starting forecasting and anomaly runs, and knowing what became of them.
 *
 * The API never computes a forecast itself. It records the run, hands the engine a job naming it,
 * and reads the results the engine writes back — so a slow or failed engine costs the screens
 * their freshness, never their availability: the last good results stay readable.
 */
@Injectable()
export class EngineRunsService {
  private readonly logger = new Logger(EngineRunsService.name);

  constructor(
    @InjectTenantRepository(AiModelRun) private readonly runs: Repository<AiModelRun>,
    @InjectQueue(AI_ENGINE_QUEUE) private readonly queue: Queue<EngineJobData>,
  ) {}

  /**
   * Queue a run, unless one of the same kind is already queued or running for the tenant — two
   * runs racing to replace the same results would only waste compute and confuse the screen.
   */
  /**
   * Whether the analytics engine (`apps/ai-engine`) is running: it renews a heartbeat key every
   * 30 s that expires after 90 s. Without this a manual «Recalculate» queued a run nobody would
   * pick up, and the screen said «Calculating…» forever (QA R3-M08).
   */
  async isEngineOnline(): Promise<boolean> {
    try {
      const client = await this.queue.client;
      return (await client.get(ENGINE_HEARTBEAT_KEY)) !== null;
    } catch {
      return false;
    }
  }

  async request(
    organizationId: string,
    kind: AiModelRunKind,
    trigger: AiModelRunTrigger,
    requestedByUserId: string | null,
    extraParams: Record<string, unknown> = {},
  ): Promise<AiModelRun> {
    // A person asking now is told the engine is stopped; the nightly schedule still queues, and
    // the engine works through the queue when it comes back.
    if (trigger === 'MANUAL' && !(await this.isEngineOnline())) {
      throw new ServiceUnavailableError('ai.engine_offline');
    }
    await this.expireStale(organizationId);
    const active = await this.runs.findOne({
      where: { organizationId, kind, status: In(['QUEUED', 'RUNNING']) },
      order: { createdAt: 'DESC' },
    });
    if (active) return active;

    const params: Record<string, unknown> = { ...DEFAULTS[kind], ...extraParams };
    const run = await this.runs.save(
      this.runs.create({ organizationId, kind, trigger, requestedByUserId, status: 'QUEUED', params }),
    );

    try {
      await this.queue.add(
        JOB_NAMES[kind],
        { organizationId, runId: run.id, kind, params },
        {
          // The run id deduplicates the enqueue; the engine deduplicates the execution by refusing
          // to start a run that is no longer QUEUED.
          jobId: run.id,
          attempts: 2,
          backoff: { type: 'exponential', delay: 60_000 },
          removeOnComplete: 100,
          removeOnFail: 500,
        },
      );
    } catch (error) {
      run.status = 'FAILED';
      run.error = `enqueue failed: ${(error as Error).message}`;
      run.finishedAt = new Date();
      await this.runs.save(run);
      this.logger.error(`Could not enqueue ${kind} run for ${organizationId}: ${(error as Error).message}`);
    }
    return run;
  }

  /** The latest run of a kind, with any run that can no longer finish already marked as failed. */
  async latest(organizationId: string, kind: AiModelRunKind): Promise<AiModelRun | null> {
    await this.expireStale(organizationId);
    return this.runs.findOne({ where: { organizationId, kind }, order: { createdAt: 'DESC' } });
  }

  latestSucceeded(organizationId: string, kind: AiModelRunKind): Promise<AiModelRun | null> {
    return this.runs.findOne({
      where: { organizationId, kind, status: 'SUCCEEDED' },
      order: { finishedAt: 'DESC' },
    });
  }

  /** Whether a scheduled run of this kind already happened recently enough to skip tonight's. */
  async ranSince(organizationId: string, kind: AiModelRunKind, since: Date): Promise<boolean> {
    return (await this.runs.count({ where: { organizationId, kind, createdAt: MoreThan(since) } })) > 0;
  }

  private async expireStale(organizationId: string): Promise<void> {
    const now = Date.now();
    const [unfinished, unstarted] = await Promise.all([
      this.runs.find({
        where: { organizationId, status: In(['QUEUED', 'RUNNING']), createdAt: LessThan(new Date(now - STALE_AFTER_MS)) },
      }),
      this.runs.find({ where: { organizationId, status: 'QUEUED', createdAt: LessThan(new Date(now - NOT_STARTED_AFTER_MS)) } }),
    ]);
    const stale = new Map<string, AiModelRun>();
    for (const run of unstarted) {
      run.error = run.error ?? RUN_NOT_STARTED;
      stale.set(run.id, run);
    }
    for (const run of unfinished) {
      run.error = run.error ?? RUN_EXPIRED;
      stale.set(run.id, run);
    }
    for (const run of stale.values()) {
      run.status = 'FAILED';
      run.finishedAt = new Date(now);
    }
    if (stale.size) await this.runs.save([...stale.values()]);
  }
}
