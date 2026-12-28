import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Observable, mergeMap } from 'rxjs';
import { EntitlementsPort } from '../saas/contracts/entitlements.contract';
import type { CompanyAvailabilityContract, PlatformModule, ProductAccessContract, SaasFeatureKey } from '@virtex/shared/types';
import { serializedUsersIn } from './dto/user-response.dto';
import { isInService, ProductEntitlementsReader } from '../control-plane/subscriptions/product-entitlements.reader';
import { CompanyPlacementReader } from '../control-plane/placement/company-placement.reader';
import { modulesOf } from '../control-plane/catalog/product-definitions';

/**
 * Stamps what the active company's plan includes, the products it works under and whether it can
 * be served at all onto every serialised user's organization.
 *
 * The client offered every screen to every plan because it had no way to know the plan: a company
 * on the entry plan saw AI, consolidation and the manager's report in its menu, and each page
 * answered 403 — one on every page, from the AI panel alone (IA-01, IA-02). The session is where
 * the client learns what it may offer (permissions, the company, its locale), and it is re-read on
 * every load and every company switch, so the plan's features travel with it: one source, in step
 * with the permissions it is combined with, and no second request to keep in sync.
 *
 * At the edge, like `LocaleInterceptor`'s `localeContext`, because twenty call sites serialise a
 * user and any one of them could forget. One lookup per company in the response, cached by the
 * company's billing generation (`EntitlementsPort.features`), so a plan change shows on the next
 * load. A failed lookup offers nothing gated: the API decides every request anyway, and offering a
 * door it would close is the defect this exists to remove.
 *
 * It runs after the handler has answered and outside `TenantConnectionInterceptor`: the request's
 * connection is gone by then. Whatever it reads must reach the database on a connection of its own
 * (`withTenant`, `dataSource.query`), never through a repository of the request.
 */
@Injectable()
export class PlanFeaturesInterceptor implements NestInterceptor {
  private readonly logger = new Logger(PlanFeaturesInterceptor.name);

  constructor(
    private readonly entitlements: EntitlementsPort,
    private readonly products: ProductEntitlementsReader,
    private readonly placements: CompanyPlacementReader,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    return next.handle().pipe(mergeMap((body) => this.stamp(body)));
  }

  private async stamp(body: unknown): Promise<unknown> {
    const organizations = serializedUsersIn(body)
      .map((user) => user.organization)
      .filter((organization): organization is NonNullable<typeof organization> => Boolean(organization?.id));
    if (organizations.length === 0) return body;

    const ids = [...new Set(organizations.map((organization) => organization.id))];
    const features = new Map<string, SaasFeatureKey[]>(
      await Promise.all(
        ids.map(async (id): Promise<[string, SaasFeatureKey[]]> => [
          id,
          await this.entitlements.features(id).catch((error: Error) => {
            this.logger.warn(`Could not read the plan features of ${id}: ${error.message}`);
            return [];
          }),
        ]),
      ),
    );
    // And the products each company works under, from the control plane: the same reading the
    // product guard decides with, so the client offers no product the API would refuse.
    const now = new Date();
    const products = new Map<string, ProductAccessContract[]>(
      await Promise.all(
        ids.map(async (id): Promise<[string, ProductAccessContract[]]> => [
          id,
          await this.products
            .entitlementsOf(id)
            .then((entitlements) => entitlements.map((entitlement) => ({ code: entitlement.product, inService: isInService(entitlement, now) })))
            .catch((error: Error) => {
              this.logger.warn(`Could not read the products of ${id}: ${error.message}`);
              return [];
            }),
        ]),
      ),
    );
    // And whether each company can be served at all: the reason `CompanyPlacementGuard` refuses
    // its routes with, so the client shows that one sentence instead of a screen of refusals. A
    // failed read says nothing: the guard decides every request anyway.
    const availability = new Map<string, CompanyAvailabilityContract | undefined>(
      await Promise.all(
        ids.map(async (id): Promise<[string, CompanyAvailabilityContract | undefined]> => [
          id,
          await this.placements.availabilityOf(id).catch((error: Error) => {
            this.logger.warn(`Could not read where ${id} is placed: ${error.message}`);
            return undefined;
          }),
        ]),
      ),
    );
    for (const organization of organizations) {
      organization.features = features.get(organization.id) ?? [];
      organization.products = products.get(organization.id) ?? [];
      // The modules its products in service run on: what the client may offer, module by module.
      const modules: PlatformModule[] = modulesOf(organization.products.filter((product) => product.inService).map((product) => product.code));
      organization.modules = modules;
      const placed = availability.get(organization.id);
      if (placed) organization.availability = placed;
    }
    return body;
  }
}
