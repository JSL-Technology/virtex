import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { ExclusiveJob } from '../../../shared/scheduling/exclusive-job';
import { forEachTenant } from '../../../shared/tenancy/tenant-job';
import { SchedulerLockService } from '../../../shared/scheduler/scheduler-lock.service';
import { externalEffectAllowed, ExternalEffect } from '../../../config/external-effects';
import { DgiiDocumentEventsService } from './dgii-document-events.service';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const EVERY_MINUTES = 15;

/**
 * Declares again to the DGII the voids of unused numbers closed here that it has yet to take (R-18).
 *
 * A void closes its numbers first and tells the authority afterwards, so an outage no longer holds
 * the range, or a connection, while the DGII is unreachable: the declaration waits here instead, and
 * every fifteen minutes the voids still pending are sent again. One slot per pass across replicas
 * (`SchedulerLockService`), and one transmission per declaration through its own lease. A refusal is
 * not retried: a person reads why and asks again. The DGII is one host for everybody, so when it
 * does not answer the rest of the pass waits for the next one.
 */
@Injectable()
export class DgiiRangeVoidReconciler {
  private readonly logger = new Logger(DgiiRangeVoidReconciler.name);

  constructor(
    private readonly events: DgiiDocumentEventsService,
    private readonly dataSource: DataSource,
    private readonly schedulerLock: SchedulerLockService,
  ) {}

  @Cron(`*/${EVERY_MINUTES} * * * *`)
  @ExclusiveJob()
  async reconcile(): Promise<void> {
    if (!externalEffectAllowed(ExternalEffect.FiscalAuthority)) return;
    await this.schedulerLock.pruneFinished('fiscal-range-voids', ONE_DAY_MS);
    await this.schedulerLock.runOnce('fiscal-range-voids', slot(EVERY_MINUTES), () =>
      forEachTenant(
        this.dataSource,
        async (organizationId) => {
          // Only the companies with something to declare: one indexed probe each.
          const [pending]: Array<{ n: number }> = await this.dataSource.query(
            `SELECT count(*)::int AS n FROM "fiscal_document_events"
              WHERE "organization_id" = $1 AND "kind" = 'NUMBER_RANGE_VOID'
                AND "stretch_closed_at" IS NOT NULL AND "status" IN ('PENDING', 'CONTINGENCY')`,
            [organizationId],
          );
          if (!pending?.n) return;
          const declared = await this.events.redeclareUndeclaredVoids(organizationId);
          if (declared) this.logger.log(`${declared} anulación(es) de e-NCF declarada(s) de nuevo a la DGII (${organizationId}).`);
        },
        undefined,
        (id, error) => this.logger.error(`Anulaciones pendientes de la empresa ${id}: ${(error as Error).message}`),
      ),
    );
  }
}

function slot(minutes: number): string {
  const size = minutes * 60 * 1000;
  return new Date(Math.floor(Date.now() / size) * size).toISOString();
}
