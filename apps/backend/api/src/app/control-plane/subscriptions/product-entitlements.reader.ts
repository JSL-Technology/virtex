import { Inject, Injectable } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { InjectDataSource } from '@nestjs/typeorm';
import { Cache } from 'cache-manager';
import { DataSource } from 'typeorm';
import { isProductCode, PRODUCT_CODES, type ProductCode } from '@virtex/shared/types';
import { inService } from '../../saas/plan-change';
import { SaasCacheKeyFactory } from '../../saas/utils/saas-cache-key.factory';

/** What a company may use of one product: the subscription it works under for it. */
export interface ProductEntitlement {
  readonly product: ProductCode;
  readonly subscriptionId: string;
  readonly planId: string | null;
  readonly status: string | null;
  readonly periodEnd: Date | null;
  readonly gracePeriodEnd: Date | null;
}

/** As the cache keeps it: dates are strings there. */
type Stored = Omit<ProductEntitlement, 'periodEnd' | 'gracePeriodEnd'> & { periodEnd: string | null; gracePeriodEnd: string | null };

/** How long an entry lives when nothing invalidates it. Every billing change bumps the generation. */
const TTL_MS = 60 * 1000;

/**
 * What each company may use, read from the control plane (M5): its enablements, product by product,
 * with the state of the subscription it works under for each one.
 *
 * Every request asks it (`ProductAccessGuard`), so it is cached per company under the company's
 * billing generation (`SaasCacheKeyFactory.limitVersion`). Every change that commits a new state —
 * a webhook, a checkout, a plan change, a company joining a group — bumps that generation
 * (`SaasService.clearOrganizationCache`), so a payment takes effect on the next request rather than
 * at the end of a TTL. Whether a subscription is in service is decided at the moment it is asked,
 * never cached: a grace period ends at its own time.
 */
@Injectable()
export class ProductEntitlementsReader {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
  ) {}

  async entitlementsOf(legalEntityId: string): Promise<ProductEntitlement[]> {
    const version = (await this.cache.get<number>(SaasCacheKeyFactory.limitVersion(legalEntityId))) || 0;
    const key = SaasCacheKeyFactory.productEntitlements(legalEntityId, version);
    const cached = await this.cache.get<Stored[]>(key);
    if (Array.isArray(cached)) return cached.map(revive);

    const rows: Array<Omit<Stored, 'periodEnd' | 'gracePeriodEnd'> & { periodEnd: Date | null; gracePeriodEnd: Date | null }> =
      await this.dataSource.query(
        `SELECT e."product_code" AS "product", s."id" AS "subscriptionId", s."plan_id" AS "planId", s."status",
                s."period_end" AS "periodEnd", s."grace_period_end" AS "gracePeriodEnd"
           FROM "control_plane"."product_enablements" e
           JOIN "control_plane"."subscriptions" s ON s."id" = e."subscription_id"
          WHERE e."legal_entity_id" = $1`,
        [legalEntityId],
      );
    const entitlements = rows
      .filter((row) => isProductCode(row.product))
      .sort((a, b) => PRODUCT_CODES.indexOf(a.product) - PRODUCT_CODES.indexOf(b.product));
    await this.cache.set(
      key,
      entitlements.map((row) => ({
        ...row,
        periodEnd: row.periodEnd ? new Date(row.periodEnd).toISOString() : null,
        gracePeriodEnd: row.gracePeriodEnd ? new Date(row.gracePeriodEnd).toISOString() : null,
      })),
      TTL_MS,
    );
    return entitlements.map((row) => ({
      ...row,
      periodEnd: row.periodEnd ? new Date(row.periodEnd) : null,
      gracePeriodEnd: row.gracePeriodEnd ? new Date(row.gracePeriodEnd) : null,
    }));
  }

  /** The products a company may use right now: enabled, under a subscription in service. */
  async productsInService(legalEntityId: string, at: Date = new Date()): Promise<ProductCode[]> {
    return (await this.entitlementsOf(legalEntityId)).filter((entitlement) => isInService(entitlement, at)).map((entitlement) => entitlement.product);
  }
}

/** Whether a company may work under this entitlement at `at`: the one rule, `inService`. */
export function isInService(entitlement: Pick<ProductEntitlement, 'status' | 'gracePeriodEnd'>, at: Date = new Date()): boolean {
  return inService({ subscriptionStatus: entitlement.status, gracePeriodEnd: entitlement.gracePeriodEnd }, at);
}

function revive(stored: Stored): ProductEntitlement {
  return {
    ...stored,
    periodEnd: stored.periodEnd ? new Date(stored.periodEnd) : null,
    gracePeriodEnd: stored.gracePeriodEnd ? new Date(stored.gracePeriodEnd) : null,
  };
}
