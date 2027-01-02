import { Injectable } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Organization } from '../entities/organization.entity';
import { NotFoundError } from '../../i18n/localized.exception';
import { InjectTenantRepository } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * Which country a tenant operates in — asked once, answered from one place.
 *
 * ## Why this exists
 *
 * "What country is this tenant in?" was a question several modules answered for themselves, and
 * two of them answered it with a constant:
 *
 *   - `payroll-run.service.ts` read `(input.countryCode ?? 'DO')`, so a run started without an
 *     explicit country was computed under Dominican rules whoever the tenant was;
 *   - HCM never asked at all, and validated every employee's identity document with the Dominican
 *     algorithms;
 *   - customers and suppliers never asked either, and validated nothing.
 *
 * A default of `'DO'` is not a fallback, it is a wrong answer that looks like a right one. The
 * tenant's country decides which tax identifiers are valid, which documents exist, which payroll
 * rules apply and which chart of accounts was provisioned.
 *
 * ## One source
 *
 * `organizations.country` is required and a reference to the fiscal-region catalogue
 * (`CompanyCountryIsOneFact1790203700000`), so every company has one, and this reads it and
 * nothing else. It used to fall back to the company's fiscal region when the country was empty,
 * and to offer `resolveOrNull`, which turned any failure — a company that does not exist, a
 * database error — into «no country» for the caller to carry on with. Neither case is left to
 * guess: a company that is not there is not found.
 *
 * ## Caching
 *
 * Per-organization and short-lived. The country never changes once the company exists; the entry
 * expires so that the map does not keep every company the process ever served.
 */
const CACHE_TTL_MS = 60 * 1000;

@Injectable()
export class TenantCountryResolver {
  private readonly cache = new Map<string, { country: string; at: number }>();

  constructor(
    @InjectTenantRepository(Organization)
    private readonly organizations: Repository<Organization>,
  ) {}

  /**
   * The tenant's ISO 3166-1 alpha-2 country.
   *
   * @throws NotFoundError when the company does not exist, or the caller may not see it.
   */
  async resolve(organizationId: string): Promise<string> {
    const cached = this.cache.get(organizationId);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.country;

    const organization = await this.organizations.findOne({
      where: { id: organizationId },
      select: { id: true, country: true },
    });
    if (!organization) {
      throw new NotFoundError('organizations.organization_with_id_not_found', { id: organizationId });
    }

    this.cache.set(organizationId, { country: organization.country, at: Date.now() });
    return organization.country;
  }
}
