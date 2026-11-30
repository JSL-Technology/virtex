import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PRODUCT_CODES, productNameKey, type ProductCode } from '@virtex/shared/types';
import { ProductAccessGuard } from './product-access.guard';
import { IS_PUBLIC_KEY } from '../../security/decorators/public.decorator';
import { ALLOW_INACTIVE_SUBSCRIPTION_KEY } from '../decorators/allow-inactive-subscription.decorator';
import { PLATFORM_MODULES, PRODUCT_SCOPE_KEY, type PlatformModule, type ProductScope } from '../../shared/product-scope/product-scope';
import { PRODUCT_DEFINITIONS, productsRunningOn } from '../../control-plane/catalog/product-definitions';
import type { ProductEntitlement, ProductEntitlementsReader } from '../../control-plane/subscriptions/product-entitlements.reader';

/** Stand-ins for the route the guard reads metadata from; the reflector here is a plain map. */
const routeHandler = (): undefined => undefined;
class RouteController {}


/**
 * Entitlement, stated as behaviour — product by product.
 *
 * The guard this replaces asked whether THE subscription was in force. It was itself the
 * replacement of one applied to 1 of 67 controllers that failed open twice over: true when the
 * principal had no organization, and no check at all when the status was null — the exact state of
 * an organization that never completed checkout. Every case it pinned is pinned here, against the
 * control plane's entitlements. Then the matrix: for each product and each platform module, a
 * company licensed for that product alone is let in exactly where the product's definition runs.
 */
describe('ProductAccessGuard', () => {
  const metadata: Record<string, unknown> = {};
  const reflector = { getAllAndOverride: (key: string) => metadata[key] } as unknown as Reflector;

  let held: ProductEntitlement[] = [];
  const reader = { entitlementsOf: jest.fn(async () => held) } as unknown as ProductEntitlementsReader;
  const guard = new ProductAccessGuard(reflector, reader);

  const context = (user: unknown): ExecutionContext =>
    ({
      getType: () => 'http',
      getHandler: () => routeHandler,
      getClass: () => RouteController,
      switchToHttp: () => ({ getRequest: () => ({ user, url: '/api/v1/anything' }) }),
    }) as unknown as ExecutionContext;

  const member = { id: 'user-1', organization: { id: 'org-1' } };

  const entitlement = (product: ProductCode, status: string | null, gracePeriodEnd: Date | null = null): ProductEntitlement => ({
    product,
    subscriptionId: `subscription-${product}`,
    planId: null,
    status,
    periodEnd: null,
    gracePeriodEnd,
  });

  const route = (scope: ProductScope) => (metadata[PRODUCT_SCOPE_KEY] = scope);

  const refusal = async (user: unknown = member) => {
    try {
      await guard.canActivate(context(user));
    } catch (error) {
      expect(error).toBeInstanceOf(ForbiddenException);
      return error as { messageKey: string; params: Record<string, unknown> };
    }
    throw new Error('expected a refusal');
  };

  beforeEach(() => {
    for (const key of Object.keys(metadata)) delete metadata[key];
    held = [entitlement('erp', 'active')];
    route({ module: 'contabilidad' });
  });

  describe('statuses that permit work', () => {
    it.each(['active', 'trialing'])('allows %s', async (status) => {
      held = [entitlement('erp', status)];
      await expect(guard.canActivate(context(member))).resolves.toBe(true);
    });

    it('allows past_due — the provider retries a failed payment for about two weeks', async () => {
      // Cutting a paying customer off on the first declined card costs far more than the two
      // weeks of service it saves.
      held = [entitlement('erp', 'past_due')];
      await expect(guard.canActivate(context(member))).resolves.toBe(true);
    });
  });

  describe('statuses that do not', () => {
    it.each(['unpaid', 'canceled', 'incomplete', 'incomplete_expired', 'paused'])('refuses %s', async (status) => {
      held = [entitlement('erp', status)];
      expect(await refusal()).toMatchObject({ messageKey: 'saas.subscription_suspended', params: { status } });
    });

    it('refuses a company with no subscription rather than treating it as a free pass', async () => {
      // A company that never completed a checkout, and was not granted one, is a provisioning
      // fault. Enabled under a subscription with no status yet is the same thing.
      held = [];
      expect((await refusal()).messageKey).toBe('saas.subscription_required');
      held = [entitlement('erp', null)];
      expect((await refusal()).messageKey).toBe('saas.subscription_required');
    });

    it('refuses a principal with no organization', async () => {
      // The cached principal is a projection and can legitimately omit the organization, so
      // `if (!user.organization) return true` was a bypass anyone could reach.
      expect((await refusal({ id: 'user-1' })).messageKey).toBe('saas.subscription_required');
    });

    it('refuses a route that never said which product it serves', async () => {
      delete metadata[PRODUCT_SCOPE_KEY];
      expect((await refusal()).messageKey).toBe('saas.product_scope_undeclared');
    });
  });

  describe('grace period', () => {
    it('allows a lapsed company inside an explicitly granted grace period', async () => {
      held = [entitlement('erp', 'unpaid', new Date(Date.now() + 7 * 24 * 60 * 60 * 1000))];
      await expect(guard.canActivate(context(member))).resolves.toBe(true);
    });

    it('refuses once the grace period has passed', async () => {
      held = [entitlement('erp', 'unpaid', new Date(Date.now() - 1000))];
      expect((await refusal()).messageKey).toBe('saas.subscription_suspended');
    });
  });

  describe('exemptions', () => {
    it('lets public routes through', async () => {
      metadata[IS_PUBLIC_KEY] = true;
      await expect(guard.canActivate(context(undefined))).resolves.toBe(true);
    });

    it('lets a route marked @AllowInactiveSubscription() through', async () => {
      // Billing, plans, authentication and organization switching: the routes a suspended
      // customer must reach in order to stop being suspended.
      metadata[ALLOW_INACTIVE_SUBSCRIPTION_KEY] = true;
      held = [entitlement('erp', 'canceled')];
      await expect(guard.canActivate(context(member))).resolves.toBe(true);
      held = [];
      await expect(guard.canActivate(context(member))).resolves.toBe(true);
    });

    it('does not run outside HTTP', async () => {
      const wsContext = { getType: () => 'ws' } as unknown as ExecutionContext;
      await expect(guard.canActivate(wsContext)).resolves.toBe(true);
    });
  });

  describe('a product is let in exactly where its definition runs', () => {
    const cases = PRODUCT_CODES.flatMap((product) => PLATFORM_MODULES.map((module) => [product, module] as const));

    it.each(cases)('a company licensed only for %s, on a route of %s', async (product: ProductCode, module: PlatformModule) => {
      held = [entitlement(product, 'active')];
      route({ module });
      if (PRODUCT_DEFINITIONS[product].modules.includes(module)) {
        await expect(guard.canActivate(context(member))).resolves.toBe(true);
      } else {
        // The 403 that says which product the route is for, never a silent 404 or a generic denial.
        expect(await refusal()).toMatchObject({
          messageKey: 'saas.product_not_enabled',
          params: { product: productNameKey(productsRunningOn(module)[0]) },
        });
      }
    });

    it('every module is reachable by the suite, and none by a product that does not run on it', () => {
      for (const module of PLATFORM_MODULES) expect(productsRunningOn(module)).toContain('erp');
      expect(productsRunningOn('rrhh')).not.toContain('retail');
      // The suite, and Accounting, whose reading and classification of documents run on it (ADR-0029).
      expect(productsRunningOn('inteligencia')).toEqual(['erp', 'accounting']);
    });

    it('one product in service is enough, even when another the company has is not', async () => {
      held = [entitlement('erp', 'canceled'), entitlement('retail', 'active')];
      route({ module: 'ventas' });
      await expect(guard.canActivate(context(member))).resolves.toBe(true);
      // …but only on a route of a product it is enabled for and in service.
      route({ module: 'rrhh' });
      expect((await refusal()).messageKey).toBe('saas.subscription_suspended');
    });

    it('a route narrowed with @ForProducts serves those products only', async () => {
      held = [entitlement('erp', 'active')];
      route({ products: ['retail'] });
      expect(await refusal()).toMatchObject({ messageKey: 'saas.product_not_enabled', params: { product: productNameKey('retail') } });
      held = [entitlement('retail', 'active')];
      await expect(guard.canActivate(context(member))).resolves.toBe(true);
    });
  });
});
