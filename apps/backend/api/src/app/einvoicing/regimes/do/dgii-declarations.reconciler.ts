import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ExclusiveJob } from '../../../shared/scheduling/exclusive-job';
import { forEachTenant } from '../../../shared/tenancy/tenant-job';
import { SchedulerLockService } from '../../../shared/scheduler/scheduler-lock.service';
import { externalEffectAllowed, ExternalEffect } from '../../../config/external-effects';
import { DgiiRangeVoidService } from './dgii-range-void.service';
import { DgiiReceivedAnswersService } from './dgii-received-answers.service';
import { TenantUnitOfWork } from '../../../shared/tenancy/tenant-unit-of-work';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const EVERY_MINUTES = 15;

/**
 * Sends the DGII again the declarations about documents that an outage kept from it: the voids of
 * unused numbers closed here (R-18) and the company's answers to the e-CF it received (QA-16).
 *
 * Both are recorded first and sent afterwards, so an outage holds nothing while the DGII is
 * unreachable: the declaration waits here instead, and every fifteen minutes what is still owed is
 * sent again. One slot per pass across replicas (`SchedulerLockService`), and one transmission per
 * declaration through its own lease. A refusal is not retried: a person reads why and asks again.
 * The DGII is one host for everybody, so when it does not answer the rest of the pass waits for the
 * next one.
 */
@Injectable()
export class DgiiDeclarationsReconciler {
  private readonly logger = new Logger(DgiiDeclarationsReconciler.name);

  constructor(
    private readonly rangeVoids: DgiiRangeVoidService,
    private readonly answers: DgiiReceivedAnswersService,
    private readonly db: TenantUnitOfWork,
    private readonly schedulerLock: SchedulerLockService,
  ) {}

  @Cron(`*/${EVERY_MINUTES} * * * *`)
  @ExclusiveJob()
  async reconcile(): Promise<void> {
    if (!externalEffectAllowed(ExternalEffect.FiscalAuthority)) return;
    await this.schedulerLock.pruneFinished('fiscal-declarations', ONE_DAY_MS);
    await this.schedulerLock.runOnce('fiscal-declarations', slot(EVERY_MINUTES), () =>
      this.db.forEachTenant(async (organizationId) => {
          // Only the companies with something to declare: one indexed probe each.
          const [owed]: Array<{ voids: number; answers: number }> = await this.db.query(
            `SELECT count(*) FILTER (WHERE "stretch_closed_at" IS NOT NULL)::int AS voids,
                    count(*) FILTER (WHERE "received_document_id" IS NOT NULL)::int AS answers
               FROM "fiscal_document_events"
              WHERE "organization_id" = $1 AND "status" IN ('PENDING', 'CONTINGENCY')
                AND ("stretch_closed_at" IS NOT NULL OR "received_document_id" IS NOT NULL)`,
            [organizationId],
          );
          const declared = owed?.voids ? await this.rangeVoids.redeclareUndeclaredVoids(organizationId) : 0;
          const answered = owed?.answers ? await this.answers.resendOwed(organizationId) : 0;
          if (declared) this.logger.log(`${declared} anulación(es) de e-NCF declarada(s) de nuevo a la DGII (${organizationId}).`);
          if (answered) this.logger.log(`${answered} respuesta(s) comercial(es) enviada(s) de nuevo a la DGII (${organizationId}).`);
        },
        undefined,
        (id, error) => this.logger.error(`Declaraciones pendientes de la empresa ${id}: ${(error as Error).message}`),
      ),
    );
  }
}

function slot(minutes: number): string {
  const size = minutes * 60 * 1000;
  return new Date(Math.floor(Date.now() / size) * size).toISOString();
}
