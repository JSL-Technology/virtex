import { lastValueFrom, of } from 'rxjs';
import { plainToInstance } from 'class-transformer';
import { ExecutionContext, CallHandler } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { DataSource } from 'typeorm';
import { SAAS_FEATURE_KEYS } from '@virtex/shared/types';
import { SAAS_PLANS } from './saas.config';
import { SaasService } from './saas.service';
import { FeatureFlagGuard, FEATURE_FLAG_KEY } from './guards/feature-flag.guard';
import { PlanFeaturesInterceptor } from '../auth/plan-features.interceptor';
import { UserResponseDto } from '../auth/dto/user-response.dto';
import { TenantConnectionInterceptor } from '../shared/tenancy/tenant-connection.interceptor';
import { currentTenantStore } from '../shared/tenancy/tenant-context';
import type { EntitlementsPort } from './contracts/entitlements.contract';
import type { ProductEntitlementsReader } from '../control-plane/subscriptions/product-entitlements.reader';
import type { CompanyPlacementReader } from '../control-plane/placement/company-placement.reader';

/** The pool, without a database: a connection refuses to be read once it has been given back. */
function pool() {
  const opened: Array<{ isReleased: boolean }> = [];
  const dataSource = {
    createQueryRunner: () => {
      const runner = {
        isReleased: false,
        isTransactionActive: false,
        connect: async () => undefined,
        query: async () => {
          if (runner.isReleased) throw new Error('Query runner already released. Cannot run queries anymore.');
          return [];
        },
        release: async () => void (runner.isReleased = true),
      };
      opened.push(runner);
      return runner;
    },
    createEntityManager: (queryRunner: unknown) => ({ queryRunner }),
  } as unknown as DataSource;
  return { dataSource, opened };
}

/**
 * What a plan includes, told to the client (IA-01, IA-02) and to every check, from one place.
 */
describe('plan features', () => {
  describe.each(SAAS_PLANS)('the $slug plan', (plan) => {
    it('declares every feature, once — none is enabled by being forgotten', () => {
      const declared = plan.features.map((feature) => feature.featureKey);
      expect([...declared].sort()).toEqual([...SAAS_FEATURE_KEYS].sort());
      expect(new Set(declared).size).toBe(declared.length);
    });
  });

  describe('SaasService.features', () => {
    /** A service with only what `features` reads: the cache, the pool and the organization repository. */
    const service = (planFeatures: Array<{ featureKey: string; isEnabled: boolean }>) => {
      const store = new Map<string, unknown>();
      const cacheManager = {
        // Over the network, as Redis is: time enough for a request's connection to be given back.
        get: jest.fn(async (key: string) => {
          await new Promise((resolve) => setTimeout(resolve, 5));
          return store.get(key);
        }),
        set: jest.fn(async (key: string, value: unknown) => void store.set(key, value)),
      };
      const { dataSource, opened } = pool();
      const orgRepository = {
        findOne: jest.fn(async () => {
          // Every repository reads on the current unit of work's connection (`patchDataAccessForTenancy`).
          await currentTenantStore()?.manager.queryRunner?.query('SELECT "organizations"');
          return { id: 'org-1', plan: { features: planFeatures } };
        }),
      };
      // Its private collaborators, set on a bare instance: the rest of its constructor is not read.
      const instance = Object.create(SaasService.prototype) as SaasService;
      Object.assign(instance as unknown as Record<string, unknown>, { cacheManager, orgRepository, dataSource });
      return { instance, store, orgRepository, dataSource, opened };
    };

    it('the enabled ones, in catalogue order, and checkFeature answers from the same list', async () => {
      const { instance } = service([
        { featureKey: 'ai_cashflow', isEnabled: true },
        { featureKey: 'ai_vision', isEnabled: true },
        { featureKey: 'ai_assistant', isEnabled: false },
      ]);
      await expect(instance.features('org-1')).resolves.toEqual(['ai_vision', 'ai_cashflow']);
      await expect(instance.checkFeature('org-1', 'ai_cashflow')).resolves.toBe(true);
      await expect(instance.checkFeature('org-1', 'ai_assistant')).resolves.toBe(false);
      await expect(instance.checkFeature('org-1', 'not_a_feature')).resolves.toBe(false);
    });

    it('read once per billing generation: a plan change shows at once', async () => {
      const { instance, store, orgRepository } = service([{ featureKey: 'ai_vision', isEnabled: true }]);
      await instance.features('org-1');
      await instance.checkFeature('org-1', 'ai_vision');
      expect(orgRepository.findOne).toHaveBeenCalledTimes(1);

      // `clearOrganizationCache` bumps the generation after a plan change commits.
      store.set('org_limit_version:org-1', 1);
      orgRepository.findOne.mockResolvedValueOnce({ id: 'org-1', plan: { features: [{ featureKey: 'ai_agents', isEnabled: true }] } } as never);
      await expect(instance.features('org-1')).resolves.toEqual(['ai_agents']);
      expect(orgRepository.findOne).toHaveBeenCalledTimes(2);
    });

    it('are still in the session a minute after signing in, when the cached answer has expired', async () => {
      // The session is described after its handler answered, outside the request's unit of work, and
      // by then the request's connection is back in the pool. The lookup went through it anyway:
      // «Query runner already released», no features, and the company's paid windows left its menu.
      const { instance, store, dataSource, opened } = service([{ featureKey: 'ai_cashflow', isEnabled: true }]);
      const request = {
        getType: () => 'http',
        switchToHttp: () => ({ getRequest: () => ({ user: { id: 'u-1', organizationId: 'org-1' } }) }),
        getHandler: () => () => undefined,
        getClass: () => class Controller {},
      } as unknown as ExecutionContext;
      const plan = new PlanFeaturesInterceptor(
        instance as unknown as EntitlementsPort,
        { entitlementsOf: async () => [] } as unknown as ProductEntitlementsReader,
        { availabilityOf: async () => ({ available: true }) } as unknown as CompanyPlacementReader,
      );
      const tenant = new TenantConnectionInterceptor(dataSource, new Reflector());
      const session = async () => {
        const user = plainToInstance(
          UserResponseDto,
          { id: 'u-1', organization: { id: 'org-1', legalName: 'QA', slug: 'qa' }, organizations: [] },
          { excludeExtraneousValues: true },
        );
        // The application's order: the plan's interceptor wraps the one that holds the connection.
        await lastValueFrom(plan.intercept(request, { handle: () => tenant.intercept(request, { handle: () => of({ user }) }) }));
        return user.organization?.features;
      };

      await expect(session()).resolves.toEqual(['ai_cashflow']);
      store.clear();
      await expect(session()).resolves.toEqual(['ai_cashflow']);
      // Answered from the cache, it takes no connection besides the request's own.
      const before = opened.length;
      await expect(session()).resolves.toEqual(['ai_cashflow']);
      expect(opened.length - before).toBe(1);
      await new Promise((resolve) => setImmediate(resolve));
      expect(opened.every((runner) => runner.isReleased)).toBe(true);
    });

    it('no plan, no features', async () => {
      const { instance, orgRepository } = service([]);
      orgRepository.findOne.mockResolvedValueOnce(null as never);
      await expect(instance.features('org-1')).resolves.toEqual([]);
    });
  });

  describe('the session', () => {
    const context = { getType: () => 'http' } as unknown as ExecutionContext;
    const handler = (body: unknown): CallHandler => ({ handle: () => of(body) });
    const user = (organizationId: string) =>
      plainToInstance(
        UserResponseDto,
        { id: `u-${organizationId}`, organization: { id: organizationId, legalName: 'QA', slug: 'qa' }, organizations: [] },
        { excludeExtraneousValues: true },
      );

    /** The control plane's reading: `pro` works under the suite in force and a lapsed Retail. */
    const products = {
      entitlementsOf: jest.fn(async (id: string) =>
        id === 'pro'
          ? [
              { product: 'erp', subscriptionId: 's1', planId: null, status: 'active', periodEnd: null, gracePeriodEnd: null },
              { product: 'retail', subscriptionId: 's2', planId: null, status: 'canceled', periodEnd: null, gracePeriodEnd: null },
            ]
          : [],
      ),
    } as unknown as ProductEntitlementsReader;

    /** The control plane's placement: `pro` is served here; `moving` is frozen for a move. */
    const placements = {
      availabilityOf: jest.fn(async (id: string) => (id === 'moving' ? { available: false, reason: 'tenant_moving' } : { available: true })),
    } as unknown as CompanyPlacementReader;

    it('every serialised user’s company carries its plan’s features, one lookup per company', async () => {
      const entitlements = { features: jest.fn(async (id: string) => (id === 'pro' ? ['ai_assistant'] : [])) };
      const interceptor = new PlanFeaturesInterceptor(entitlements as unknown as EntitlementsPort, products, placements);
      const body = { data: [user('pro'), user('pro'), user('starter')] };

      const out = (await lastValueFrom(interceptor.intercept(context, handler(body)))) as typeof body;

      expect(out.data.map((member) => member.organization?.features)).toEqual([['ai_assistant'], ['ai_assistant'], []]);
      expect(entitlements.features).toHaveBeenCalledTimes(2);
    });

    it('and the products it works under, each with whether it is in service — what the product guard decides with', async () => {
      const entitlements = { features: jest.fn(async () => []) };
      const interceptor = new PlanFeaturesInterceptor(entitlements as unknown as EntitlementsPort, products, placements);
      const out = (await lastValueFrom(interceptor.intercept(context, handler({ user: user('pro') })))) as { user: UserResponseDto };
      expect(JSON.parse(JSON.stringify(out.user)).organization.products).toEqual([
        { code: 'erp', inService: true },
        { code: 'retail', inService: false },
      ]);
      // And the modules of the products in service only: the lapsed Retail adds nothing.
      expect(JSON.parse(JSON.stringify(out.user)).organization.modules).toEqual([
        'plataforma',
        'identidad',
        'configuracion',
        'contabilidad',
        'finanzas',
        'ventas',
        'compras',
        'inventario',
        'rrhh',
        'reportes',
        'inteligencia',
      ]);
      const none = (await lastValueFrom(interceptor.intercept(context, handler({ user: user('starter') })))) as { user: UserResponseDto };
      expect(none.user.organization?.products).toEqual([]);
      // No product in service, no module offered: the client shows only what concerns the person.
      expect(none.user.organization?.modules).toEqual([]);
    });

    it('serialised: the field survives `excludeExtraneousValues`', async () => {
      const entitlements = { features: jest.fn(async () => ['ai_vision']) };
      const interceptor = new PlanFeaturesInterceptor(entitlements as unknown as EntitlementsPort, products, placements);
      const out = (await lastValueFrom(interceptor.intercept(context, handler({ user: user('org-1') })))) as { user: UserResponseDto };
      expect(JSON.parse(JSON.stringify(out.user)).organization.features).toEqual(['ai_vision']);
    });

    it('a failed lookup offers nothing gated, and the session is still served', async () => {
      const entitlements = { features: jest.fn(async () => Promise.reject(new Error('redis down'))) };
      const failing = { entitlementsOf: jest.fn(async () => Promise.reject(new Error('redis down'))) } as unknown as ProductEntitlementsReader;
      const failingPlacements = { availabilityOf: jest.fn(async () => Promise.reject(new Error('redis down'))) } as unknown as CompanyPlacementReader;
      const interceptor = new PlanFeaturesInterceptor(entitlements as unknown as EntitlementsPort, failing, failingPlacements);
      const out = (await lastValueFrom(interceptor.intercept(context, handler({ user: user('org-1') })))) as { user: UserResponseDto };
      expect(out.user.organization?.features).toEqual([]);
      // And offers no product: the API decides every request anyway.
      expect(out.user.organization?.products).toEqual([]);
      // Nor claims an availability it could not read.
      expect(out.user.organization?.availability).toBeUndefined();
    });

    it('and whether the company can be served at all, with the reason its routes would answer with', async () => {
      const entitlements = { features: jest.fn(async () => []) };
      const interceptor = new PlanFeaturesInterceptor(entitlements as unknown as EntitlementsPort, products, placements);
      const served = (await lastValueFrom(interceptor.intercept(context, handler({ user: user('pro') })))) as { user: UserResponseDto };
      expect(JSON.parse(JSON.stringify(served.user)).organization.availability).toEqual({ available: true });
      const frozen = (await lastValueFrom(interceptor.intercept(context, handler({ user: user('moving') })))) as { user: UserResponseDto };
      expect(JSON.parse(JSON.stringify(frozen.user)).organization.availability).toEqual({ available: false, reason: 'tenant_moving' });
    });
  });

  describe('a refusal names the feature in words (IA-02)', () => {
    it('as its catalogue key, in the list the client renders, not as the identifier', async () => {
      const guard = new FeatureFlagGuard(
        { getAllAndOverride: (key: string) => (key === FEATURE_FLAG_KEY ? 'ai_anomalies' : undefined) } as never,
        { checkFeature: async () => false } as never,
      );
      const context = {
        getHandler: () => null,
        getClass: () => null,
        switchToHttp: () => ({ getRequest: () => ({ user: { organizationId: 'org-1' } }) }),
      } as unknown as ExecutionContext;

      await expect(guard.canActivate(context)).rejects.toMatchObject({
        messageKey: 'saas.feature_disabled',
        params: { feature: ['saas.features.ai_anomalies'], featureKey: 'ai_anomalies' },
      });
    });
  });
});
