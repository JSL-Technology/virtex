import type { CompanyAvailabilityContract, CompanyUnavailableReason } from '@virtex/shared/types';

/**
 * Where the control plane places a company, and whether it may be served: one rule, for a request
 * (`CompanyPlacementGuard`) and for a scheduled job (`forEachTenant`) alike (M5,
 * docs/arquitectura/02 §8; ADR-0005, ADR-0011).
 *
 * Here, in the platform layer, because both need it and the platform depends on nothing. The
 * control plane keeps the states (its entities use these enums) and the guard that answers a
 * request, and the tenancy layer keeps the loop every scheduled job runs through.
 */

export enum TenantStatus {
  ACTIVE = 'ACTIVE',
  SUSPENDED = 'SUSPENDED',
  /** Frozen while its companies are copied to another cell. */
  MOVING = 'MOVING',
  /** Holds no company any more; kept for its history. */
  CLOSED = 'CLOSED',
}

export enum SubscriberOrganizationStatus {
  ACTIVE = 'ACTIVE',
  SUSPENDED = 'SUSPENDED',
  CLOSED = 'CLOSED',
}

export enum CellStatus {
  ACTIVE = 'ACTIVE',
  /** Takes no new tenants; those it hosts are being moved out. */
  DRAINING = 'DRAINING',
  CLOSED = 'CLOSED',
}

/**
 * Where the control plane places a company: its tenant and that tenant's state, the cell that hosts
 * it, and the customer above it.
 */
export interface CompanyPlacement {
  readonly legalEntityId: string;
  readonly tenantId: string;
  readonly tenantStatus: TenantStatus;
  readonly cellCode: string;
  readonly cellStatus: CellStatus;
  readonly subscriberOrganizationId: string;
  readonly organizationStatus: SubscriberOrganizationStatus;
}

export const AVAILABLE: CompanyAvailabilityContract = Object.freeze({ available: true });

/**
 * Whether the cell `servingCell` may serve the company placed at `placement`, and if not, why.
 *
 * The questions go from the outside in, so the answer names the widest cause:
 * 1. the company is unknown, or lives in another cell;
 * 2. the cell itself is closed;
 * 3. the customer is closed or suspended;
 * 4. the tenant is closed, suspended or moving.
 *
 * Only `ACTIVE` serves, and `DRAINING` for a cell: a draining cell takes no new tenants but still
 * serves the ones it hosts until they move. A state this code does not know is refused, never
 * served. Adding one to the database without teaching this function about it fails closed.
 */
export function availabilityOf(placement: CompanyPlacement | null, servingCell: string): CompanyAvailabilityContract {
  if (!placement) return unavailable('unknown_company');
  if (placement.cellCode !== servingCell) return unavailable('other_cell');
  if (placement.cellStatus !== CellStatus.ACTIVE && placement.cellStatus !== CellStatus.DRAINING) return unavailable('cell_closed');

  switch (placement.organizationStatus) {
    case SubscriberOrganizationStatus.ACTIVE:
      break;
    case SubscriberOrganizationStatus.CLOSED:
      return unavailable('organization_closed');
    default:
      return unavailable('organization_suspended');
  }

  switch (placement.tenantStatus) {
    case TenantStatus.ACTIVE:
      return AVAILABLE;
    case TenantStatus.MOVING:
      return unavailable('tenant_moving');
    case TenantStatus.CLOSED:
      return unavailable('tenant_closed');
    default:
      return unavailable('tenant_suspended');
  }
}

/** Anything that runs a query: a data source, an entity manager or a query runner. */
interface Queryable {
  query(sql: string, parameters?: unknown[]): Promise<unknown>;
}

/**
 * The placement of the companies named, or of every company when none are named, oldest first.
 *
 * `organizations` is the directory of companies, not a tenant table, so it is read before any
 * tenant context exists, as `ActiveTenantGuard` reads it. The control plane is read-only for the
 * application role. A company the control plane does not know is absent.
 */
export async function readPlacements(db: Queryable, legalEntityIds?: readonly string[]): Promise<CompanyPlacement[]> {
  const named = legalEntityIds !== undefined;
  if (named && legalEntityIds.length === 0) return [];
  return (await db.query(
    `SELECT o."id" AS "legalEntityId",
            t."id" AS "tenantId", t."status" AS "tenantStatus",
            c."code" AS "cellCode", c."status" AS "cellStatus",
            so."id" AS "subscriberOrganizationId", so."status" AS "organizationStatus"
       FROM "organizations" o
       JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id"
       JOIN "control_plane"."cells" c ON c."code" = t."cell_code"
       JOIN "control_plane"."subscriber_organizations" so ON so."id" = t."subscriber_organization_id"
      ${named ? 'WHERE o."id" = ANY($1::uuid[])' : ''}
      ORDER BY o."created_at" ASC, o."id" ASC`,
    named ? [[...new Set(legalEntityIds)]] : [],
  )) as CompanyPlacement[];
}

function unavailable(reason: CompanyUnavailableReason): CompanyAvailabilityContract {
  return { available: false, reason };
}
