import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { COUNTERPARTS_CHANGED, CounterpartsChangedEvent, ISSUER_MAY_SEND, IssuerMaySendEvent } from '../contracts/taxpayer-registry/taxpayer-registry.events';
import { runAsTenantJob } from '../shared/tenancy/tenant-job';
import { FiscalSubmissionService } from './services/fiscal-submission.service';

/**
 * Sends at once what waited for the company's standing as a taxpayer: somebody answered for it, or the
 * authority reinstated the company. Losing one costs an hour, which is when they are tried again anyway.
 */
@Injectable()
export class IssuerStandingListener {
  private readonly logger = new Logger(IssuerStandingListener.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly submissions: FiscalSubmissionService,
  ) {}

  @OnEvent(ISSUER_MAY_SEND, { async: true })
  async onAnsweredFor({ organizationId, countryCode }: IssuerMaySendEvent): Promise<void> {
    try {
      const waiting = await runAsTenantJob(this.dataSource, organizationId, () => this.submissions.requeueNotConfigured(organizationId, countryCode));
      if (waiting > 0) this.logger.log({ event: 'documents_released', organizationId, waiting });
    } catch (error) {
      this.logger.error({ event: 'documents_not_released', organizationId, error: (error as Error).message });
    }
  }

  @OnEvent(COUNTERPARTS_CHANGED, { async: true })
  async onReinstated({ organizationId, countryCode, subjectType, changes }: CounterpartsChangedEvent): Promise<void> {
    if (subjectType === 'ORGANIZATION' && changes.some((change) => change.to === 'ACTIVE')) await this.onAnsweredFor({ organizationId, countryCode });
  }
}
