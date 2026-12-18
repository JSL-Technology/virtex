import { ExclusiveJob } from '../shared/scheduling/exclusive-job';

import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { forEachTenant } from '../shared/tenancy/tenant-job';
import { AnalyticalReportingService } from './analytical-reporting.service';
import {
  analyticalFactCheckFailures,
  analyticalFactDriftRows,
  analyticalFactLastCheck,
  analyticalFactRepairs,
} from './analytical-metrics';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

/**
 * The hourly freshness check of the analytical cube.
 *
 * It used to `REFRESH MATERIALIZED VIEW` — which the application role, not being the view's owner,
 * could not do, so it failed every hour into a log line. The facts are now kept current by the
 * database itself; what is left for a job is to prove it: compare each company's facts with its
 * ledger (`analytics_fact_drift()`), and when they differ, say so and rebuild that company.
 *
 * A drift found is a defect in the triggers or a write that bypassed them, never routine, so it is
 * logged as a warning and counted. One company failing never stops the others (`forEachTenant`).
 */
@Injectable()
export class AnalyticalReportingCron {
  private readonly logger = new Logger(AnalyticalReportingCron.name);

  constructor(
    private readonly reportingService: AnalyticalReportingService,
    private readonly db: TenantUnitOfWork,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  @ExclusiveJob()
  async handleCron(only?: readonly string[]): Promise<void> {
    let failures = 0;
    await this.db.forEachTenant(async (organizationId) => {
        const drift = await this.reportingService.drift();
        if (drift.missing === 0 && drift.unexpected === 0) return;
        this.logger.warn(
          `Analytical facts out of step with the ledger for organization ${organizationId}: ` +
            `${drift.missing} missing or different, ${drift.unexpected} unexpected. Rebuilding.`,
        );
        analyticalFactDriftRows.inc({ kind: 'missing' }, drift.missing);
        analyticalFactDriftRows.inc({ kind: 'unexpected' }, drift.unexpected);
        await this.reportingService.rebuildFacts();
        analyticalFactRepairs.inc();
      },
      only,
      (organizationId, error) => {
        failures++;
        analyticalFactCheckFailures.inc();
        this.logger.error(
          `Analytical freshness check failed for organization ${organizationId}`,
          (error as Error)?.stack ?? String(error),
        );
      },
    );
    if (failures === 0) analyticalFactLastCheck.setToCurrentTime();
  }
}
