import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { productNameKey, type ProductCode } from '@virtex/shared/types';
import type { HttpRequest as Request } from '../../common/http/http.types';
import { IS_PUBLIC_KEY } from '../../security/decorators/public.decorator';
import { ALLOW_INACTIVE_SUBSCRIPTION_KEY } from '../decorators/allow-inactive-subscription.decorator';
import { ForbiddenError } from '../../i18n/localized.exception';
import { PRODUCT_SCOPE_KEY, type ProductScope } from '../../shared/product-scope/product-scope';
import { productsRunningOn } from '../../control-plane/catalog/product-definitions';
import { isInService, ProductEntitlementsReader } from '../../control-plane/subscriptions/product-entitlements.reader';

/**
 * The server refuses what the company is not licensed for, product by product (docs/arquitectura/02
 * §6, 15; ADR-0025).
 *
 * Every route says which platform module it belongs to (`@InModule`), or which products it serves
 * (`@ForProducts`). The products allowed in are the ones whose definition runs on that module
 * (`PRODUCT_DEFINITIONS`), and a request passes only when the company it acts in works under a
 * subscription of one of them that is in service. What a company may use is read from the control
 * plane (`ProductEntitlementsReader`), not from a copy on the company.
 *
 * It replaces `SubscriptionActiveGuard`, which asked one question — is THE subscription in force —
 * when a company can now have one per product. Its rules stay, for the same reasons:
 * - global, and closed by default;
 * - a principal without an organization, a company without a subscription, and a route that never
 *   said which product it serves are all refused. The last is what `verify:product-scope` keeps
 *   from happening;
 * - a route a suspended customer must still reach (paying, seeing what they owe, exporting their
 *   data, signing out) says so with `@AllowInactiveSubscription()`.
 *
 * What it answers:
 * - `saas.subscription_required`: the company works under no subscription at all;
 * - `saas.product_not_enabled`: none of the products of the route is enabled for it — the 403 of a
 *   company licensed for Retail asking for payroll;
 * - `saas.subscription_suspended`: enabled, but no subscription of those products is in service.
 */
@Injectable()
export class ProductAccessGuard implements CanActivate {
  private readonly logger = new Logger(ProductAccessGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly entitlements: ProductEntitlementsReader,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;

    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;

    const request = context.switchToHttp().getRequest<Request & { user?: { id?: string; organization?: { id?: string } } }>();
    const user = request.user;
    // No principal on a non-public route means the auth guard already rejected it, or a
    // misconfiguration. Either way there is no company whose licence can be checked.
    if (!user) return true;

    const scope = this.reflector.getAllAndOverride<ProductScope | undefined>(PRODUCT_SCOPE_KEY, targets);
    if (!scope) {
      this.logger.error(
        { event: 'product_scope_undeclared', url: request.url, handler: context.getHandler().name, controller: context.getClass().name },
        '[LICENSING] A route that declares no product was refused.',
      );
      throw new ForbiddenError('saas.product_scope_undeclared');
    }

    if (this.reflector.getAllAndOverride<boolean>(ALLOW_INACTIVE_SUBSCRIPTION_KEY, targets)) return true;

    const organizationId = user.organization?.id;
    if (!organizationId) {
      this.logger.error(
        { event: 'entitlement_no_organization', userId: user.id, url: request.url },
        '[BILLING] Authenticated principal has no organization; refusing.',
      );
      throw new ForbiddenError('saas.subscription_required');
    }

    const allowed: readonly ProductCode[] = scope.products ?? productsRunningOn(scope.module);
    const entitlements = await this.entitlements.entitlementsOf(organizationId);
    if (!entitlements.some((entitlement) => entitlement.status)) {
      // A company that never completed a checkout — and was not granted one — is a provisioning
      // fault, never a free pass.
      this.logger.error(
        { event: 'entitlement_no_status', organizationId, url: request.url },
        '[BILLING] Organization has no subscription; refusing.',
      );
      throw new ForbiddenError('saas.subscription_required');
    }

    const enabled = entitlements.filter((entitlement) => allowed.includes(entitlement.product) && entitlement.status);
    if (!enabled.length) {
      this.logger.warn(
        { event: 'product_not_enabled', organizationId, allowed, url: request.url },
        '[LICENSING] Refusing a route of a product the company is not enabled for.',
      );
      throw new ForbiddenError('saas.product_not_enabled', { product: productNameKey(allowed[0] ?? 'erp') });
    }

    // In force, or inside a grace period explicitly granted — the one way a lapsed company keeps
    // working: deliberately, with an end date, rather than by accident.
    const now = new Date();
    if (enabled.some((entitlement) => isInService(entitlement, now))) return true;

    this.logger.warn(
      { event: 'entitlement_denied', organizationId, status: enabled[0].status, url: request.url },
      '[BILLING] Refusing request for a company whose subscription is not in good standing.',
    );
    throw new ForbiddenError('saas.subscription_suspended', { status: enabled[0].status });
  }
}
