import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { RegistryJob, RegistryLoadingService, TAXPAYER_REGISTRY_QUEUE } from './registry-loading.service';

/**
 * One at a time: a load is a minute of work for the database, and two of a country cannot be under
 * way anyway. The lock is long because comparing a whole registry is a single statement.
 */
@Processor(TAXPAYER_REGISTRY_QUEUE, { concurrency: 1, lockDuration: 120_000 })
export class TaxpayerRegistryProcessor extends WorkerHost {
  constructor(private readonly loading: RegistryLoadingService) {
    super();
  }

  async process(job: Job<RegistryJob>): Promise<void> {
    if (job.name === 'tell') return this.loading.tell(job.data.versionId);
    await this.loading.load(job.data.versionId, job.attemptsMade + 1 >= (job.opts.attempts ?? 1));
  }
}
