import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { TaxpayerAnswer, TaxpayerCheckRequest, TaxpayerChecks, TaxpayerRegistry, TaxpayerSubjectType } from '../contracts/taxpayer-registry/taxpayer-registry.contract';
import { withTenant } from '../shared/tenancy/tenant-job';
import { TaxpayerCheck } from './entities/taxpayer-check.entity';

/** Checks of one record shown: the latest, not its whole life. */
const CHECKS_SHOWN = 50;

/** What the registry answered about a company's records, asked and kept (`taxpayer_checks`). */
@Injectable()
export class TaxpayerChecksService extends TaxpayerChecks {
  private readonly logger = new Logger(TaxpayerChecksService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly registry: TaxpayerRegistry,
  ) {
    super();
  }

  async record(request: TaxpayerCheckRequest): Promise<TaxpayerAnswer> {
    const answer = await this.registry.lookup(request.countryCode, request.taxId);
    // Where there is no registry there is nothing to give evidence of.
    if (answer.outcome === 'UNAVAILABLE' && !answer.source) return answer;
    try {
      await withTenant(this.dataSource, request.organizationId, () =>
        this.dataSource.manager.insert(TaxpayerCheck, {
          organizationId: request.organizationId,
          subjectType: request.subjectType,
          subjectId: request.subjectId,
          occasion: request.occasion,
          countryCode: answer.countryCode,
          taxId: answer.taxId,
          outcome: answer.outcome,
          status: answer.taxpayer?.status ?? null,
          versionId: answer.source?.versionId ?? null,
          actorUserId: request.actorUserId,
        }),
      );
    } catch (error) {
      // The document or the record it accompanies is done and stands: what is lost is its evidence, and that is said.
      this.logger.error({ event: 'taxpayer_check_not_kept', organizationId: request.organizationId, subject: request.subjectType, subjectId: request.subjectId, error: (error as Error).message });
    }
    return answer;
  }

  /** What the registry said of a record, newest first. */
  history(organizationId: string, subjectType: TaxpayerSubjectType, subjectId: string): Promise<TaxpayerCheck[]> {
    return this.dataSource.getRepository(TaxpayerCheck).find({
      where: { organizationId, subjectType, subjectId },
      order: { checkedAt: 'DESC' },
      take: CHECKS_SHOWN,
    });
  }
}
