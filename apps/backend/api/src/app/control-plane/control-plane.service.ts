import { actAsTenantWithin } from '../shared/tenancy/tenant-job';
import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { TenantDirectoryPort } from '../shared/tenancy/ports/tenant-directory.port';
import { ConflictError, ForbiddenError, InternalServerError } from '../i18n/localized.exception';
import { PlanChangeReason } from '../saas/plan-change';
import { OrganizationMemberRole } from './entities/organization-member.entity';
import { TenantStatus } from './entities/tenant.entity';
import { SubscriptionsService } from './subscriptions/subscriptions.service';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';

/** Where a legal entity is: its tenant, that tenant's state and cell, and the customer it belongs to. */
export interface LegalEntityPlacement {
  readonly legalEntityId: string;
  readonly legalName: string;
  readonly tenantId: string;
  readonly tenantStatus: TenantStatus;
  readonly cellCode: string;
  readonly subscriberOrganizationId: string;
}

/** The roles of an organization that administer its contract (docs/arquitectura/02 §5). */
const CONTRACT_ADMINISTRATORS: readonly OrganizationMemberRole[] = [OrganizationMemberRole.OWNER, OrganizationMemberRole.ADMIN];

/**
 * The control plane's directory: which customer each legal entity belongs to, and in which tenant
 * and cell its data lives (ADR-0005, ADR-0011).
 *
 * The database keeps the invariants for every path — a company is always in exactly one open tenant,
 * changes tenant only through the move below and only within its cell, and a tenant or a customer
 * left empty is removed (`ControlPlaneTenancy1789900000000`). This service is the procedures that
 * change the directory on purpose, and the questions the rest of the product asks it.
 *
 * None of it grants access to any company's data. Being a member of an organization is the
 * contract; entering a company is `user_organizations`, and acting in it, its roles.
 */
@Injectable()
export class ControlPlaneService implements TenantDirectoryPort {
  constructor(
    private readonly db: TenantUnitOfWork,
    private readonly subscriptions: SubscriptionsService,
  ) {}

  async tenantsOf(legalEntityIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const placements = await this.placementsOf(this.db.manager, legalEntityIds);
    return new Map(placements.map((placement) => [placement.legalEntityId, placement.tenantId]));
  }

  /** The placement of each legal entity named that exists. */
  async placementsOf(manager: EntityManager, legalEntityIds: readonly string[]): Promise<LegalEntityPlacement[]> {
    if (!legalEntityIds.length) return [];
    return manager.query(
      `SELECT o."id" AS "legalEntityId", o."legal_name" AS "legalName", t."id" AS "tenantId", t."status" AS "tenantStatus",
              t."cell_code" AS "cellCode", t."subscriber_organization_id" AS "subscriberOrganizationId"
         FROM "organizations" o
         JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id"
        WHERE o."id" = ANY($1::uuid[])`,
      [[...new Set(legalEntityIds)]],
    );
  }

  /**
   * The tenant a new company of `parentId`'s group is created in: the parent's, which must be open.
   * Refused rather than left to the database, so the person is told why in their language.
   */
  async tenantForNewMemberOf(manager: EntityManager, parentId: string): Promise<string> {
    const [parent] = await this.placementsOf(manager, [parentId]);
    if (!parent) throw new InternalServerError('organizations.parent_organization_not_found');
    if (parent.tenantStatus !== TenantStatus.ACTIVE) {
      throw new ConflictError('organizations.tenant_not_accepting_companies', { company: parent.legalName });
    }
    return parent.tenantId;
  }

  /**
   * Records the person who signed up as the owner of the organization their new company created.
   *
   * Only for that moment: a company created without a tenant is a customer of its own, and the
   * person who contracted it is the one who administers the contract. Idempotent, so a retried
   * signup does not fail on a row it already wrote.
   */
  async recordFounder(manager: EntityManager, legalEntityId: string, userId: string): Promise<void> {
    const [placement] = await this.placementsOf(manager, [legalEntityId]);
    if (!placement) throw new InternalServerError('organizations.organization_with_id_not_found', { id: legalEntityId });
    await manager.query(
      `INSERT INTO "control_plane"."organization_members" ("subscriber_organization_id", "user_id", "role")
       VALUES ($1, $2, $3)
       ON CONFLICT ("subscriber_organization_id", "user_id") DO NOTHING`,
      [placement.subscriberOrganizationId, userId, OrganizationMemberRole.OWNER],
    );
  }

  /** Whether `userId` administers the contract of the organization `subscriberOrganizationId`. */
  async administersContract(manager: EntityManager, subscriberOrganizationId: string, userId: string): Promise<boolean> {
    const [row] = await manager.query(
      `SELECT EXISTS (
         SELECT 1 FROM "control_plane"."organization_members"
          WHERE "subscriber_organization_id" = $1 AND "user_id" = $2 AND "role" = ANY($3::text[])
       ) AS "ok"`,
      [subscriberOrganizationId, userId, CONTRACT_ADMINISTRATORS],
    );
    return Boolean(row?.ok);
  }

  /**
   * `subsidiaryId`, with the companies it controls, joins `parentId`'s tenant: a group's companies
   * share one customer and one tenant (docs/arquitectura/02 §2), which is what lets an operation of
   * the group stay within one tenant (§4). Call it inside the transaction that links them.
   *
   * Moving a company to another customer changes the contract it is billed under, so the person must
   * administer the contract it leaves, not only the company: an administrator of one company of a
   * customer cannot hand it to another. Its subscriptions follow the rule of
   * `SubscriptionsService.carryAcross`. Within one cell the move is a change of directory and no row
   * travels; between cells it is a copy of the data, not this.
   *
   * @returns the companies whose entitlement changed, for the caller to invalidate after the commit.
   */
  async joinGroup(manager: EntityManager, parentId: string, subsidiaryId: string, actorUserId: string): Promise<string[]> {
    const placements = await this.placementsOf(manager, [parentId, subsidiaryId]);
    const parent = placements.find((p) => p.legalEntityId === parentId);
    const subsidiary = placements.find((p) => p.legalEntityId === subsidiaryId);
    if (!parent || !subsidiary) throw new InternalServerError('organizations.subsidiary_not_found');
    if (parent.tenantId === subsidiary.tenantId) return [];

    for (const side of [parent, subsidiary]) {
      if (side.tenantStatus !== TenantStatus.ACTIVE) {
        throw new ConflictError('organizations.tenant_not_accepting_companies', { company: side.legalName });
      }
    }
    if (parent.cellCode !== subsidiary.cellCode) {
      throw new ConflictError('organizations.subsidiary_in_another_cell', { company: subsidiary.legalName });
    }
    if (
      subsidiary.subscriberOrganizationId !== parent.subscriberOrganizationId &&
      !(await this.administersContract(manager, subsidiary.subscriberOrganizationId, actorUserId))
    ) {
      throw new ForbiddenError('organizations.subsidiary_contract_not_administered', { company: subsidiary.legalName });
    }

    // The company and those it controls today — the part of its old tenant that is its group.
    // Read AS the company that moves: its links live in its own tenant, and the structure is
    // visible only inside the tenant of the company asking (AUDIT-008), so read from the parent's
    // context the companies below it would not be found and would stay behind in the old tenant,
    // splitting the group. The person administers it (`linkSubsidiary` checked that first).
    // «Today» is the moving company's (L-9c): a control that ends today ended on its calendar.
    const moving: Array<{ id: string }> = await actAsTenantWithin(manager, subsidiaryId, async () =>
      manager.query(
        `WITH RECURSIVE "below" ("id") AS (
           SELECT $1::uuid
           UNION
           SELECT s."subsidiary_organization_id"
             FROM "organization_subsidiaries" s
             JOIN "below" b ON s."parent_organization_id" = b."id"
            WHERE s."control_ended_on" IS NULL OR s."control_ended_on" > $3::date
         )
         SELECT o."id" FROM "below" b JOIN "organizations" o ON o."id" = b."id" WHERE o."tenant_id" = $2`,
        [subsidiaryId, subsidiary.tenantId, await organizationToday(manager, subsidiaryId)],
      ),
    );
    const movingIds = moving.map((row) => row.id);
    // Their subscriptions first: the move releases the tenant it empties, and with it the customer
    // and whatever subscription of its were still there.
    const stale =
      subsidiary.subscriberOrganizationId === parent.subscriberOrganizationId
        ? []
        : await this.subscriptions.carryAcross(manager, movingIds, parent.subscriberOrganizationId, parentId, {
            reason: PlanChangeReason.BILLED_THROUGH_PARENT,
            changedBy: actorUserId,
          });
    await this.moveLegalEntities(manager, movingIds, parent.tenantId);
    return stale;
  }

  /**
   * The move procedure, within one cell. The database refuses a change of tenant that does not say
   * it is this procedure (`app.tenant_move`), and one that would leave the cell; the setting is on
   * for the one statement that moves and off again before anything else runs in the transaction. A
   * tenant it leaves empty is removed, and its customer with it if that was its last tenant.
   */
  private async moveLegalEntities(manager: EntityManager, legalEntityIds: readonly string[], toTenantId: string): Promise<void> {
    if (!legalEntityIds.length) return;
    await manager.query(`SELECT set_config('app.tenant_move', 'on', true)`);
    await manager.query(
      `UPDATE "organizations" SET "tenant_id" = $1 WHERE "id" = ANY($2::uuid[]) AND "tenant_id" <> $1`,
      [toTenantId, legalEntityIds],
    );
    await manager.query(`SELECT set_config('app.tenant_move', 'off', true)`);
  }
}
