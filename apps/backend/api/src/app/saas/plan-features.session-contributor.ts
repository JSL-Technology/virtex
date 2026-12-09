import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  SessionCompanyFacts,
  SessionContributor,
  SessionContributorRegistry,
} from '../contracts/session/session-contributor.contract';
import { EntitlementsPort } from './contracts/entitlements.contract';

/**
 * Tells the session what each company's plan includes (IA-01, IA-02), from Subscriptions, which
 * owns the answer (ARQ-07).
 *
 * The client offered every screen to every plan because it had no way to know the plan: a company
 * on the entry plan saw AI, consolidation and the manager's report in its menu, and each page
 * answered 403. The session is re-read on every load and every company switch, so the plan's
 * features travel with it, in step with the permissions they are combined with.
 *
 * One lookup per company, cached by the company's billing generation (`EntitlementsPort.features`),
 * so a plan change shows on the next load. A failed lookup offers nothing gated: the API decides
 * every request anyway, and offering a door it would close is the defect this exists to remove.
 */
@Injectable()
export class PlanFeaturesSessionContributor implements SessionContributor, OnModuleInit {
  readonly contributorName = 'saas.plan-features';
  private readonly logger = new Logger(PlanFeaturesSessionContributor.name);

  constructor(
    private readonly entitlements: EntitlementsPort,
    private readonly registry: SessionContributorRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async contribute(companyIds: readonly string[]): Promise<ReadonlyMap<string, SessionCompanyFacts>> {
    return new Map(
      await Promise.all(
        companyIds.map(async (id): Promise<[string, SessionCompanyFacts]> => [
          id,
          {
            features: await this.entitlements.features(id).catch((error: Error) => {
              this.logger.warn(`Could not read the plan features of ${id}: ${error.message}`);
              return [];
            }),
          },
        ]),
      ),
    );
  }
}
