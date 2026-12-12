import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { ExclusiveJob } from '../../../shared/scheduling/exclusive-job';
import { forEachTenant } from '../../../shared/tenancy/tenant-job';
import { SchedulerLockService } from '../../../shared/scheduler/scheduler-lock.service';
import { externalEffectAllowed, ExternalEffect } from '../../../config/external-effects';
import { DgiiCounterpartyDeliveryService } from './dgii-counterparty-delivery.service';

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
    private readonly dataSource: DataSource,
    private readonly schedulerLock: SchedulerLockService,
  ) {}

  @Cron(`*/${EVERY_MINUTES} * * * *`)
  @ExclusiveJob()
  async reconcile(): Promise<void> {
    if (!externalEffectAllowed(ExternalEffect.FiscalAuthority)) return;
    await this.schedulerLock.pruneFinished('fiscal-counterparty-deliveries', ONE_DAY_MS);
    let authorityUnreachable = false;
    await this.schedulerLock.runOnce('fiscal-counterparty-deliveries', slot(EVERY_MINUTES), () =>
      forEachTenant(
        this.dataSource,
        async (organizationId) => {
          if (authorityUnreachable) return;
          const added = await this.deliveries.enqueue(organizationId);
          if (added) this.logger.log(`${added} e-CF aceptado(s) en cola de entrega al receptor (${organizationId}).`);
          for (const due of await this.deliveries.findDue(organizationId, 25)) {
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
      ),
    );
  }
}

function slot(minutes: number): string {
  const size = minutes * 60 * 1000;
  return new Date(Math.floor(Date.now() / size) * size).toISOString();
}
