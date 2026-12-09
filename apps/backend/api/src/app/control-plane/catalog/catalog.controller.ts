import { Controller, Get } from '@nestjs/common';
import { productDescriptionKey, productNameKey, type ProductCode, type ProductLifecycle } from '@virtex/shared/types';
import { CurrentUser } from '../../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../security/principal';
import { AuthenticatedOnly } from '../../security/decorators/authenticated-only.decorator';
import { AllowInactiveSubscription } from '../../saas/decorators/allow-inactive-subscription.decorator';
import { InModule } from '../../shared/product-scope/product-scope';
import { isInService, ProductEntitlementsReader } from '../subscriptions/product-entitlements.reader';
import { ProductCatalogService } from './product-catalog.service';

/** A product the company may open, as the launcher shows it. */
export interface OfferedProduct {
  readonly code: ProductCode;
  readonly lifecycle: ProductLifecycle;
  /** Catalogue keys: the name and the line that says what it is for. */
  readonly nameKey: string;
  readonly descriptionKey: string;
  /** Where this cell serves it — from the cell's configuration, never written in a client. */
  readonly url: string;
  /** In force, or inside a grace period granted. A lapsed product is shown, with the way to billing. */
  readonly inService: boolean;
}

/**
 * The products a company may open (docs/arquitectura/08 §3; innegociable 8).
 *
 * A product is offered only when it is all three at once:
 * - deployed in this cell: the cell's configuration gives its address;
 * - enabled for the company: it works under a subscription of it;
 * - in a lifecycle that may be shown: `ga`, `preview` (enabled is how a preview is offered) or
 *   `retired` (a subscription that stands keeps working until it ends); `planned` never.
 *
 * Nothing else decides what a launcher shows, and no client writes a product's address
 * (`verify:advertised-products`).
 */
@InModule('identidad')
@Controller('catalog')
export class CatalogController {
  constructor(
    private readonly catalog: ProductCatalogService,
    private readonly entitlements: ProductEntitlementsReader,
  ) {}

  @Get('products')
  @AuthenticatedOnly('Every member sees the products of the company they act in: the launcher, not a privilege.')
  // A company whose subscription lapsed still sees its products, marked out of service, so the
  // launcher can send it to billing instead of showing nothing.
  @AllowInactiveSubscription()
  async products(@CurrentUser() user: AuthenticatedUser): Promise<OfferedProduct[]> {
    const deployments = this.catalog.deployments();
    const lifecycles = new Map((await this.catalog.entries()).map((entry) => [entry.code, entry.lifecycle]));
    const now = new Date();
    return (await this.entitlements.entitlementsOf(user.organizationId))
      .filter((entitlement) => entitlement.status && deployments.has(entitlement.product))
      .filter((entitlement) => {
        const lifecycle = lifecycles.get(entitlement.product);
        return lifecycle !== undefined && lifecycle !== 'planned';
      })
      .map((entitlement) => ({
        code: entitlement.product,
        lifecycle: lifecycles.get(entitlement.product) as ProductLifecycle,
        nameKey: productNameKey(entitlement.product),
        descriptionKey: productDescriptionKey(entitlement.product),
        url: deployments.get(entitlement.product) as string,
        inService: isInService(entitlement, now),
      }));
  }
}
