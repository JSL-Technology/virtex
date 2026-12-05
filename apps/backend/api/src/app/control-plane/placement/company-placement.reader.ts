import { Inject, Injectable } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { InjectDataSource } from '@nestjs/typeorm';
import { Cache } from 'cache-manager';
import { DataSource } from 'typeorm';
import type { CompanyAvailabilityContract } from '@virtex/shared/types';
import { SaasCacheKeyFactory } from '../../saas/utils/saas-cache-key.factory';
import { ProductCatalogService } from '../catalog/product-catalog.service';
import { availabilityOf, readPlacements, type CompanyPlacement } from '../../shared/tenancy/placement';

/**
 * How long a placement is trusted when nothing invalidates it.
 *
 * Short on purpose. A tenant is suspended or frozen for a move by an operator acting on the control
 * plane, not by this application, which may only read it (`GRANT SELECT`). Any change this
 * application commits for a company bumps its cache generation, and an operator's change takes
 * effect within this window.
 */
const TTL_MS = 15 * 1000;

/** What the cache holds for a company the control plane does not know. */
const UNKNOWN = 'unknown';

/**
 * Where the control plane places each company, read for every request (M5, docs/arquitectura/02 §8).
 *
 * The tenant guard used to answer one question, whether the person may enter the company, from
 * `user_organizations`. The control plane knows four more things, and none of them was asked:
 * - whether the tenant is active, suspended, closed, or frozen while it moves to another cell;
 * - whether the customer above it is active;
 * - which cell hosts it;
 * - whether that cell still serves.
 *
 * A suspended customer kept working, and a tenant being copied to another cell kept taking writes
 * the copy would never see.
 *
 * Cached per company under its cache generation (`SaasCacheKeyFactory.limitVersion`, bumped by
 * `SaasService.clearOrganizationCache` after every committed change that concerns the company).
 */
@Injectable()
export class CompanyPlacementReader {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
    private readonly catalog: ProductCatalogService,
  ) {}

  /** The company's placement, or null when the control plane does not know it. */
  async placementOf(legalEntityId: string): Promise<CompanyPlacement | null> {
    const version = (await this.cache.get<number>(SaasCacheKeyFactory.limitVersion(legalEntityId))) || 0;
    const key = SaasCacheKeyFactory.companyPlacement(legalEntityId, version);
    const cached = await this.cache.get<CompanyPlacement | typeof UNKNOWN>(key);
    if (cached === UNKNOWN) return null;
    if (cached) return cached;

    const [row] = await readPlacements(this.dataSource, [legalEntityId]);
    await this.cache.set(key, row ?? UNKNOWN, TTL_MS);
    return row ?? null;
  }

  /** Whether this cell may serve the company now, and if not, why. */
  async availabilityOf(legalEntityId: string): Promise<CompanyAvailabilityContract> {
    return availabilityOf(await this.placementOf(legalEntityId), this.catalog.cellCode());
  }
}
