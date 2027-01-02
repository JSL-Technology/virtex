import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { AI_REPORTS_QUEUE, ReportsService } from './reports.service';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/** Writes queued reports, each inside its own tenant's context (row-level security applies). */
@Processor(AI_REPORTS_QUEUE)
export class ReportsProcessor extends WorkerHost {
  private readonly logger = new Logger(ReportsProcessor.name);

  constructor(
    private readonly reports: ReportsService,
    private readonly db: TenantUnitOfWork,
  ) {
    super();
  }

  async process(job: Job<{ organizationId: string; reportId: string }>): Promise<void> {
    const attempts = Number(job.opts?.attempts ?? 1);
    const finalAttempt = job.attemptsMade + 1 >= attempts;
    try {
      await this.db.run(job.data.organizationId, () =>
        this.reports.generate(job.data.organizationId, job.data.reportId, finalAttempt),
      );
    } catch (error) {
      this.logger.warn(`Report ${job.data.reportId} failed (attempt ${job.attemptsMade + 1}/${attempts}): ${(error as Error).message}`);
      throw error;
    }
  }
}
