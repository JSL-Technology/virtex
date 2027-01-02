import { Injectable, OnModuleInit } from '@nestjs/common';
import { Repository } from 'typeorm';
import {
  ApprovalSource,
  ApprovalViewer,
  ApproveInput,
  PendingDecision,
  RejectInput,
} from '../contracts/approvals/approval-source.contract';
import { ApprovalSourceRegistry } from '../contracts/approvals/approval-source.registry';
import { PERMISSIONS } from '../shared/permissions';
import { PurchaseOrder, PurchaseOrderStatus } from './entities/purchase-order.entity';
import { PurchaseRequisition, PurchaseRequisitionStatus } from './entities/purchase-requisition.entity';
import { ProcurementService } from './procurement.service';
import { PurchaseOrdersService } from './purchase-orders.service';
import type { DataAccess } from '../shared/tenancy/tenant-unit-of-work';
import { InjectTenantRepository, TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';
import { fullNameOf, namesOfCompanyPeople } from '../shared/tenancy/company-people';

/**
 * Whether the viewer is the only member of the company — the one case where approving your own
 * document is allowed, because there is nobody else to ask (the same rule the services enforce).
 */
async function aloneInCompany(dataSource: DataAccess, viewer: ApprovalViewer): Promise<boolean> {
  const rows: Array<{ count: number }> = await dataSource.query(
    'SELECT COUNT(*)::int AS count FROM user_organizations WHERE organization_id = $1 AND user_id <> $2',
    [viewer.organizationId, viewer.userId],
  );
  return Number(rows[0]?.count ?? 0) === 0;
}

/** Purchase orders awaiting approval, in the approvals inbox (QA A-11). */
@Injectable()
export class PurchaseOrderApprovalSource implements ApprovalSource, OnModuleInit {
  readonly sourceId = 'purchase_order';
  readonly decidePermission = PERMISSIONS.PROCUREMENT_APPROVE;

  constructor(
    private readonly registry: ApprovalSourceRegistry,
    private readonly orders: PurchaseOrdersService,
    @InjectTenantRepository(PurchaseOrder) private readonly repository: Repository<PurchaseOrder>,
    private readonly db: TenantUnitOfWork,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async pendingFor(viewer: ApprovalViewer): Promise<PendingDecision[]> {
    const pending = await this.repository.find({
      where: { organizationId: viewer.organizationId, status: PurchaseOrderStatus.PENDING_APPROVAL },
      relations: { supplier: true },
      order: { orderDate: 'ASC', number: 'ASC' },
      take: 200,
    });
    const alone = pending.length ? await aloneInCompany(this.db, viewer) : false;
    return pending.map((order) => {
      const own = order.createdByUserId === viewer.userId && !alone;
      return {
        source: this.sourceId,
        id: order.id,
        documentTypeKey: 'approvals.document_type.purchase_order',
        number: order.number,
        party: order.supplier?.name ?? null,
        amount: Number(order.total),
        currencyCode: order.currencyCode,
        requestedAt: order.orderDate,
        route: `/purchasing/orders/${order.id}/edit`,
        step: null,
        canDecide: !own,
        blockedReasonKey: own ? 'approvals.blocked.own_request' : null,
        version: order.version,
      };
    });
  }

  async approve(id: string, viewer: ApprovalViewer, input: ApproveInput = {}): Promise<void> {
    await this.ensurePending(id, viewer);
    await this.orders.approve(id, viewer.organizationId, viewer.userId, input.expectedVersion);
  }

  async reject(id: string, viewer: ApprovalViewer, input: RejectInput): Promise<void> {
    await this.ensurePending(id, viewer);
    await this.orders.reject(id, viewer.organizationId, viewer.userId, input.reason, input.expectedVersion);
  }

  /**
   * A decision reached by a business process may arrive while the order is still a draft (the
   * process starts when the order is created). The order is submitted first, through the same
   * transition a person would use, so its history reads «submitted, then approved» like any other.
   */
  private async ensurePending(id: string, viewer: ApprovalViewer): Promise<void> {
    const order = await this.repository.findOne({ where: { id, organizationId: viewer.organizationId } });
    if (order?.status === PurchaseOrderStatus.DRAFT) {
      await this.orders.submit(id, viewer.organizationId, order.createdByUserId ?? viewer.userId);
    }
  }
}

/** Purchase requisitions awaiting approval, in the approvals inbox (QA A-11). */
@Injectable()
export class RequisitionApprovalSource implements ApprovalSource, OnModuleInit {
  readonly sourceId = 'purchase_requisition';
  readonly decidePermission = PERMISSIONS.PROCUREMENT_APPROVE;

  constructor(
    private readonly registry: ApprovalSourceRegistry,
    private readonly requisitions: ProcurementService,
    @InjectTenantRepository(PurchaseRequisition) private readonly repository: Repository<PurchaseRequisition>,
    private readonly db: TenantUnitOfWork,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async pendingFor(viewer: ApprovalViewer): Promise<PendingDecision[]> {
    const pending = await this.repository.find({
      where: { organizationId: viewer.organizationId, status: PurchaseRequisitionStatus.PENDING_APPROVAL },
      order: { requiredDate: 'ASC', number: 'ASC' },
      take: 200,
    });
    if (pending.length === 0) return [];
    const alone = await aloneInCompany(this.db, viewer);
    const names = await this.requesterNames([...new Set(pending.map((r) => r.requestedByUserId))]);
    return pending.map((requisition) => {
      const own = requisition.requestedByUserId === viewer.userId && !alone;
      return {
        source: this.sourceId,
        id: requisition.id,
        documentTypeKey: 'approvals.document_type.purchase_requisition',
        number: requisition.number,
        party: names.get(requisition.requestedByUserId) ?? null,
        amount: Number(requisition.totalAmount),
        currencyCode: null,
        requestedAt: requisition.requiredDate,
        route: `/purchasing/requisitions/${requisition.id}/edit`,
        step: null,
        canDecide: !own,
        blockedReasonKey: own ? 'approvals.blocked.own_request' : null,
        version: requisition.version,
      };
    });
  }

  async approve(id: string, viewer: ApprovalViewer, input: ApproveInput = {}): Promise<void> {
    await this.requisitions.approve(id, viewer.organizationId, viewer.userId, input.expectedVersion);
  }

  async reject(id: string, viewer: ApprovalViewer, input: RejectInput): Promise<void> {
    await this.requisitions.reject(id, viewer.organizationId, viewer.userId, input.reason, input.expectedVersion);
  }

  /**
   * The requesters' names only — the inbox shows who asked, nothing else about them; also when
   * they have since left the company (`organization_people_names`).
   */
  private async requesterNames(ids: string[]): Promise<Map<string, string>> {
    const names = await namesOfCompanyPeople(this.db, ids);
    return new Map([...names].map(([id, name]) => [id, fullNameOf(name) ?? '']));
  }
}
