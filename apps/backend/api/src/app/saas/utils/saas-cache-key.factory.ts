export class SaasCacheKeyFactory {
  static limitVersion(orgId: string): string {
    return `org_limit_version:${orgId}`;
  }

  static limitCheck(orgId: string, version: number | string, resource: string): string {
    return `plan_limit_check:${orgId}:${version}:${resource}`;
  }

  /** Every capability the organization's plan grants, under one key per cache generation. */
  static planFeatures(orgId: string, version: number | string): string {
    return `plan_features:${orgId}:${version}`;
  }

  /** What a company may use, product by product, under one key per cache generation. */
  static productEntitlements(orgId: string, version: number | string): string {
    return `product_entitlements:${orgId}:${version}`;
  }

  /** Where the control plane places a company, under one key per cache generation. */
  static companyPlacement(orgId: string, version: number | string): string {
    return `company_placement:${orgId}:${version}`;
  }

  static limitNotice(notice: string, orgId: string, resource: string, limit: number): string {
    return `debounce:${notice}:${orgId}:${resource}:${limit}`;
  }
}
