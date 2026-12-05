/**
 * Where each legal entity's data lives, as the control plane records it (ADR-0005).
 *
 * Declared here, by the tenancy layer that enforces the rules, and implemented by the control plane
 * (`control-plane/control-plane.service.ts`), which keeps the directory: platform does not depend
 * on identity, and a port is the surface `verify:boundaries` admits between them — the same move
 * `active-tenant.ports.ts` made for the guard.
 */
export abstract class TenantDirectoryPort {
  /** The tenant of each legal entity named. One that does not exist is absent from the map. */
  abstract tenantsOf(legalEntityIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
}
