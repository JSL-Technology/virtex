import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { RegistrySource, TaxpayerRegistry, TaxpayerSubjectSource } from '../contracts/taxpayer-registry/taxpayer-registry.contract';
import { type TaxpayerStatus, taxpayerRegistryOf } from '../markets';
import { organizationFiscalIdentity } from '../organizations/contracts/fiscal-identity.contract';

/** Records read and asked about at a time. */
const PAGE = 2_000;
/** Records shown: enough to work through; the counts say how many there are. */
const SHOWN = 500;

type StateToReview = Exclude<TaxpayerStatus, 'ACTIVE'> | 'NOT_LISTED' | 'INVALID';

export interface CounterpartReview {
  /** Which version answered; null when there is none to ask, and then nothing was reviewed. */
  source: RegistrySource | null;
  reviewed: number;
  /** How many are in each state worth a look. */
  counts: Partial<Record<StateToReview, number>>;
  records: Array<{ subjectId: string; name: string; taxId: string; state: StateToReview; link: string }>;
}

/**
 * Every customer or supplier of a company against the registry in force, for those recorded before it
 * was: from then on each is checked when it is recorded and told when it changes. Nothing is kept.
 */
@Injectable()
export class CounterpartReviewService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly registry: TaxpayerRegistry,
  ) {}

  async review(organizationId: string, subject: TaxpayerSubjectSource): Promise<CounterpartReview> {
    const review: CounterpartReview = { source: null, reviewed: 0, counts: {}, records: [] };
    const country = (await organizationFiscalIdentity(this.dataSource.manager, organizationId))?.country;
    if (!country || !taxpayerRegistryOf(country)) return review;

    for (let offset = 0; ; offset += PAGE) {
      const page = await subject.records(organizationId, country, offset, PAGE);
      const answers = await this.registry.lookupMany(country, page.map(({ taxId }) => taxId));
      for (const { subjectId, name, taxId } of page) {
        const answer = answers.get(taxId);
        if (!answer?.source) continue;
        review.source = answer.source;
        review.reviewed++;
        const state = answer.outcome === 'NOT_LISTED' || answer.outcome === 'INVALID' ? answer.outcome : answer.taxpayer?.status;
        if (!state || state === 'ACTIVE') continue;
        review.counts[state] = (review.counts[state] ?? 0) + 1;
        if (review.records.length < SHOWN) review.records.push({ subjectId, name, taxId, state, link: subject.link(subjectId) });
      }
      if (page.length < PAGE) return review;
    }
  }
}
