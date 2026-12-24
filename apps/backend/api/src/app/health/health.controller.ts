import { Controller, Get, HttpCode, HttpStatus, Inject, Res } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { InjectDataSource } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { MALWARE_SCANNER, MalwareScanner } from '../common/uploads/scanning/malware-scanner';
import { AuthenticatedOnly } from '../security/decorators/authenticated-only.decorator';
import { Public } from '../security/decorators/public.decorator';
import { processIsEnding } from '../shared/process/ending';
import { InModule } from '../shared/product-scope/product-scope';

/** How long a dependency may take to answer a readiness probe before it counts as down. */
const PROBE_TIMEOUT_MS = 2000;

async function probe(check: () => Promise<unknown>): Promise<'up' | 'down'> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      check(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), PROBE_TIMEOUT_MS);
      }),
    ]);
    return 'up';
  } catch {
    return 'down';
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Queue depth, for the queues that still exist.
 *
 * This used to report on `balance-updates-v2`, the queue that applied account balance deltas after
 * the posting transaction committed. Balances are derived from the journal now, so there is no
 * such queue and nothing to be behind on.
 */
@InModule('plataforma')
@Controller('health')
export class HealthController {
  constructor(
    @InjectQueue('account-jobs') private readonly accountJobsQueue: Queue,
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(MALWARE_SCANNER) private readonly malwareScanner: MalwareScanner,
  ) {}

  /**
   * Liveness: the process answers (audit 2026-10-31, OBS-03). Public and dependency-free on
   * purpose — an orchestrator that restarted the API because the database blinked would turn an
   * outage of one into an outage of both.
   */
  @Get('live')
  @Public()
  @HttpCode(HttpStatus.OK)
  live() {
    return { status: 'ok' };
  }

  /**
   * Readiness: the API can serve, because its database and its Redis answer. 503 when either does
   * not, so a load balancer stops routing here until they do. Public, with nothing of any tenant
   * in it — only which dependency is down. Also 503 once the process was asked to end, so nothing
   * new is sent to a replica that is finishing (`shared/process/ending.ts`).
   *
   * The malware scanner is reported, not required (`up`, `down`, or `off` in development): without
   * it the API still serves everything but the files people send, which it refuses with 503
   * `MALWARE_SCAN_UNAVAILABLE` until the scanner answers again. Taking every instance out of
   * rotation for it would turn a scanner restarting into an outage of the whole product. Its alert
   * is `upload_scans_total{outcome="unavailable"}` (DEPLOYMENT.md, "Malware scanning").
   */
  @Get('ready')
  @Public()
  async ready(@Res({ passthrough: true }) reply: { status: (code: number) => unknown }) {
    if (processIsEnding()) {
      reply.status(HttpStatus.SERVICE_UNAVAILABLE);
      return { status: 'ending' };
    }
    const [database, redis, malwareScanner] = await Promise.all([
      probe(() => this.dataSource.query('SELECT 1')),
      // Any command proves the connection; asking for the queue's counts is one BullMQ exposes.
      probe(() => this.accountJobsQueue.getJobCounts('wait')),
      // Bounded by the scanner itself (`PING`, two seconds), and never thrown.
      this.malwareScanner.status(),
    ]);
    const ready = database === 'up' && redis === 'up';
    reply.status(ready ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return { status: ready ? 'ok' : 'unavailable', checks: { database, redis, malwareScanner } };
  }

  @Get('queues')
  @AuthenticatedOnly(
    'Queue depth and worker liveness. Operational telemetry with no tenant data in it; the payload is\n' +
    'the same for every caller.',
  )
  async getQueueHealth() {
    return [
      {
        name: this.accountJobsQueue.name,
        counts: await this.accountJobsQueue.getJobCounts(
          'wait',
          'active',
          'completed',
          'failed',
          'delayed',
        ),
      },
    ];
  }
}
