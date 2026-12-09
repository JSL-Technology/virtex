import { lastValueFrom, of } from 'rxjs';
import { plainToInstance } from 'class-transformer';
import { ExecutionContext, CallHandler } from '@nestjs/common';
import { SAAS_FEATURE_KEYS } from '@virtex/shared/types';
import { SAAS_PLANS } from './saas.config';
import { SaasService } from './saas.service';
import { FeatureFlagGuard, FEATURE_FLAG_KEY } from './guards/feature-flag.guard';
import { SessionCompositionInterceptor } from '../auth/session-composition.interceptor';
import { SessionContributorRegistry } from '../contracts/session/session-contributor.contract';
import { PlanFeaturesSessionContributor } from './plan-features.session-contributor';
import { CompanyAccessSessionContributor } from '../control-plane/session/company-access.session-contributor';
import { UserResponseDto } from '../auth/dto/user-response.dto';
import type { EntitlementsPort } from './contracts/entitlements.contract';
import type { ProductEntitlementsReader } from '../control-plane/subscriptions/product-entitlements.reader';
import type { CompanyPlacementReader } from '../control-plane/placement/company-placement.reader';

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
    /** A service with only what `features` reads: the cache and the organization repository. */
    const service = (planFeatures: Array<{ featureKey: string; isEnabled: boolean }>) => {
      const store = new Map<string, unknown>();
      const cacheManager = {
        get: jest.fn(async (key: string) => store.get(key)),
        set: jest.fn(async (key: string, value: unknown) => void store.set(key, value)),
      };
      const orgRepository = { findOne: jest.fn(async () => ({ id: 'org-1', plan: { features: planFeatures } })) };
      // Its private collaborators, set on a bare instance: the rest of its constructor is not read.
      const instance = Object.create(SaasService.prototype) as SaasService;
      Object.assign(instance as unknown as Record<string, unknown>, { cacheManager, orgRepository });
      return { instance, store, orgRepository };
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

    it('no plan, no features', async () => {
      const { instance, orgRepository } = service([]);
      orgRepository.findOne.mockResolvedValueOnce(null as never);
      await expect(instance.features('org-1')).resolves.toEqual([]);
    });
  });

  describe('the session', () => {
    /**
     * The application's composition: Identity finds the companies, Subscriptions says the plan's
     * features, the control plane says the products and availability (ARQ-07).
     */
    const composed = (entitlements: EntitlementsPort, productReader: ProductEntitlementsReader, placementReader: CompanyPlacementReader) => {
      const registry = new SessionContributorRegistry();
      new PlanFeaturesSessionContributor(entitlements, registry).onModuleInit();
      new CompanyAccessSessionContributor(productReader, placementReader, registry).onModuleInit();
      return new SessionCompositionInterceptor(registry);
    };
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
      const interceptor = composed(entitlements as unknown as EntitlementsPort, products, placements);
      const body = { data: [user('pro'), user('pro'), user('starter')] };

      const out = (await lastValueFrom(interceptor.intercept(context, handler(body)))) as typeof body;

      expect(out.data.map((member) => member.organization?.features)).toEqual([['ai_assistant'], ['ai_assistant'], []]);
      expect(entitlements.features).toHaveBeenCalledTimes(2);
    });

    it('and the products it works under, each with whether it is in service — what the product guard decides with', async () => {
      const entitlements = { features: jest.fn(async () => []) };
      const interceptor = composed(entitlements as unknown as EntitlementsPort, products, placements);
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
      const interceptor = composed(entitlements as unknown as EntitlementsPort, products, placements);
      const out = (await lastValueFrom(interceptor.intercept(context, handler({ user: user('org-1') })))) as { user: UserResponseDto };
      expect(JSON.parse(JSON.stringify(out.user)).organization.features).toEqual(['ai_vision']);
    });

    it('a failed lookup offers nothing gated, and the session is still served', async () => {
      const entitlements = { features: jest.fn(async () => Promise.reject(new Error('redis down'))) };
      const failing = { entitlementsOf: jest.fn(async () => Promise.reject(new Error('redis down'))) } as unknown as ProductEntitlementsReader;
      const failingPlacements = { availabilityOf: jest.fn(async () => Promise.reject(new Error('redis down'))) } as unknown as CompanyPlacementReader;
      const interceptor = composed(entitlements as unknown as EntitlementsPort, failing, failingPlacements);
      const out = (await lastValueFrom(interceptor.intercept(context, handler({ user: user('org-1') })))) as { user: UserResponseDto };
      expect(out.user.organization?.features).toEqual([]);
      // And offers no product: the API decides every request anyway.
      expect(out.user.organization?.products).toEqual([]);
      // Nor claims an availability it could not read.
      expect(out.user.organization?.availability).toBeUndefined();
    });

    it('a contributor failing as a whole costs only its own facts: the session is still served', async () => {
      const entitlements = { features: jest.fn(async () => ['ai_vision']) };
      const registry = new SessionContributorRegistry();
      new PlanFeaturesSessionContributor(entitlements as unknown as EntitlementsPort, registry).onModuleInit();
      registry.register({ contributorName: 'broken', contribute: async () => Promise.reject(new Error('boom')) });
      const out = (await lastValueFrom(new SessionCompositionInterceptor(registry).intercept(context, handler({ user: user('org-1') })))) as {
        user: UserResponseDto;
      };
      expect(out.user.organization?.features).toEqual(['ai_vision']);
      expect(out.user.organization?.products).toBeUndefined();
    });

    it('and whether the company can be served at all, with the reason its routes would answer with', async () => {
      const entitlements = { features: jest.fn(async () => []) };
      const interceptor = composed(entitlements as unknown as EntitlementsPort, products, placements);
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
