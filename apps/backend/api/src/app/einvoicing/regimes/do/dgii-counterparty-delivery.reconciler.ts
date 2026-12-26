import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ClusterGauges } from '../../../shared/observability/cluster-gauges';
import { processIsEnding } from '../../../shared/process/ending';
import { ExclusiveJob } from '../../../shared/scheduling/exclusive-job';
import { forEachTenant } from '../../../shared/tenancy/tenant-job';
import { SchedulerLockService } from '../../../shared/scheduler/scheduler-lock.service';
import { externalEffectAllowed, ExternalEffect } from '../../../config/external-effects';
import { DgiiCounterpartyDeliveryService } from './dgii-counterparty-delivery.service';
import '../../services/fiscal-metrics';
import { reconcilerConcurrency } from '../../services/fiscal-submission.reconciler';
import { TenantUnitOfWork } from '../../../shared/tenancy/tenant-unit-of-work';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const EVERY_MINUTES = 2;

/**
 * Delivers accepted e-CF to their buyers' receptors (audit 2026-12-12, N-01).
 *
 * Every two minutes, each pass claimed through `SchedulerLockService` for its slot and each delivery
 * through its own lease, so several replicas never send one document twice. The buyers are many
 * independent hosts, so one buyer that does not answer delays only its own documents; the DGII's
 * directory is one host for everybody, so when IT does not answer the pass stops and waits for the
 * next one, as the submission reconciler does with the authority itself.
 */
@Injectable()
export class DgiiCounterpartyDeliveryReconciler {
  private readonly logger = new Logger(DgiiCounterpartyDeliveryReconciler.name);

  constructor(
    private readonly deliveries: DgiiCounterpartyDeliveryService,
    private readonly db: TenantUnitOfWork,
    private readonly schedulerLock: SchedulerLockService,
    private readonly gauges: ClusterGauges,
  ) {}

  @Cron(`*/${EVERY_MINUTES} * * * *`)
  @ExclusiveJob()
  async reconcile(): Promise<void> {
    if (!externalEffectAllowed(ExternalEffect.FiscalAuthority)) return;
    await this.schedulerLock.pruneFinished('fiscal-counterparty-deliveries', ONE_DAY_MS);
    let authorityUnreachable = false;
    const open = new Map<string, number>();
    await this.schedulerLock.runOnce('fiscal-counterparty-deliveries', slot(EVERY_MINUTES), () =>
      this.db.forEachTenant(async (organizationId) => {
          await this.tally(organizationId, open);
          if (authorityUnreachable || processIsEnding()) return;
          const added = await this.deliveries.enqueue(organizationId);
          if (added) this.logger.log(`${added} e-CF aceptado(s) en cola de entrega al receptor (${organizationId}).`);
          for (const due of await this.deliveries.findDue(organizationId, 25)) {
            if (processIsEnding()) return;
            const outcome = await this.deliveries.deliver(due.id, organizationId).catch((error) => {
              this.logger.warn(`Entrega ${due.id} no se pudo intentar: ${(error as Error).message}`);
              return null;
            });
            if (outcome?.authorityUnreachable) {
              authorityUnreachable = true;
              this.logger.warn('Directorio de la DGII inaccesible: el resto de las entregas espera a la próxima pasada.');
              return;
            }
          }
        },
        undefined,
        (id, error) => this.logger.error(`Entrega al receptor falló para la empresa ${id}: ${(error as Error).message}`),
        undefined,
        // Companies in parallel, bounded like the outbox (audit 2026-12-13, A-03): each buyer's
        // receptor is its own host, and one slow receptor no longer delays every other company.
        { concurrency: reconcilerConcurrency() },
      ).then(() => this.publish(open)),
    );
  }

  /** This tenant's open deliveries, counted before the pass works on them. */
  private async tally(organizationId: string, open: Map<string, number>): Promise<void> {
    const rows: Array<{ country_code: string; status: string; n: number }> = await this.db.query(
      `SELECT country_code, status, count(*)::int AS n FROM fiscal_counterparty_deliveries
        WHERE organization_id = $1 AND status IN ('PENDING', 'NOT_RECEIVED', 'FAILED')
        GROUP BY country_code, status`,
      [organizationId],
    );
    for (const row of rows) {
      const key = `${row.country_code}|${row.status}`;
      open.set(key, (open.get(key) ?? 0) + row.n);
    }
  }

  private publish(open: Map<string, number>): Promise<void> {
    return this.gauges.publish('fiscal-counterparty-deliveries', {
      fiscal_counterparty_deliveries_open: [...open].map(([key, value]) => {
        const [country, status] = key.split('|');
        return { labels: { country, status }, value };
      }),
    });
  }
}

function slot(minutes: number): string {
  const size = minutes * 60 * 1000;
  return new Date(Math.floor(Date.now() / size) * size).toISOString();
}
