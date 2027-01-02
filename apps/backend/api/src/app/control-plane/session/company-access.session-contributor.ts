import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { CompanyAvailabilityContract, ProductAccessContract } from '@virtex/shared/types';
import {
  SessionCompanyFacts,
  SessionContributor,
  SessionContributorRegistry,
} from '../../contracts/session/session-contributor.contract';
import { isInService, ProductEntitlementsReader } from '../subscriptions/product-entitlements.reader';
import { CompanyPlacementReader } from '../placement/company-placement.reader';
import { modulesOf } from '../catalog/product-definitions';

/**
 * Tells the session, from the control plane that owns the answers (ARQ-07), what each company
 * works under and whether it can be served at all:
 *
 * - `products`: each product it contracts and whether it is in service right now — the same
 *   reading `ProductAccessGuard` decides with, so the client offers no product the API would
 *   refuse;
 * - `modules`: the platform modules its products in service run on, which the client offers
 *   module by module;
 * - `availability`: the reason `CompanyPlacementGuard` would refuse its routes with (a tenant being
 *   moved, a cell down), so the client shows that one sentence instead of a screen of refusals.
 *
 * A failed lookup claims nothing: no product (and so no module), and no availability. The guards
 * decide every request anyway.
 */
@Injectable()
export class CompanyAccessSessionContributor implements SessionContributor, OnModuleInit {
  readonly contributorName = 'control-plane.company-access';
  private readonly logger = new Logger(CompanyAccessSessionContributor.name);

  constructor(
    private readonly products: ProductEntitlementsReader,
    private readonly placements: CompanyPlacementReader,
    private readonly registry: SessionContributorRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async contribute(companyIds: readonly string[], now: Date): Promise<ReadonlyMap<string, SessionCompanyFacts>> {
    return new Map(
      await Promise.all(
        companyIds.map(async (id): Promise<[string, SessionCompanyFacts]> => {
          const [products, availability] = await Promise.all([this.productsOf(id, now), this.availabilityOf(id)]);
          const facts: SessionCompanyFacts = {
            products,
            modules: modulesOf(products.filter((product) => product.inService).map((product) => product.code)),
          };
          if (availability) facts.availability = availability;
          return [id, facts];
        }),
      ),
    );
  }

  private productsOf(id: string, now: Date): Promise<ProductAccessContract[]> {
    return this.products
      .entitlementsOf(id)
      .then((entitlements) => entitlements.map((entitlement) => ({ code: entitlement.product, inService: isInService(entitlement, now) })))
      .catch((error: Error) => {
        this.logger.warn(`Could not read the products of ${id}: ${error.message}`);
        return [];
      });
  }

  private availabilityOf(id: string): Promise<CompanyAvailabilityContract | undefined> {
    return this.placements.availabilityOf(id).catch((error: Error) => {
      this.logger.warn(`Could not read where ${id} is placed: ${error.message}`);
      return undefined;
    });
  }
}
