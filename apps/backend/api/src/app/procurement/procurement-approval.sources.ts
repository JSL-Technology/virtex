import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { PurchaseOrderStatus, PurchaseRequisitionStatus } from '@virtex/shared/types';
import {
  ApprovalSource,
  ApprovalViewer,
  PendingDecision,
} from '../contracts/approvals/approval-source.contract';
import { ApprovalSourceRegistry } from '../contracts/approvals/approval-source.registry';
import { PERMISSIONS } from '../shared/permissions';
import { PurchaseOrder } from './entities/purchase-order.entity';
import { PurchaseRequisition } from './entities/purchase-requisition.entity';
import { OWN_REQUEST_KEY, isAloneInCompany } from './own-document.rule';
import { ProcurementService } from './procurement.service';
import { PurchaseOrdersService } from './purchase-orders.service';

/** Purchase orders awaiting approval, in the approvals inbox (QA A-11). */
@Injectable()
export class PurchaseOrderApprovalSource implements ApprovalSource, OnModuleInit {
  readonly sourceId = 'purchase_order';
  readonly decidePermission = PERMISSIONS.PROCUREMENT_APPROVE;

  constructor(
    private readonly registry: ApprovalSourceRegistry,
    private readonly orders: PurchaseOrdersService,
    @InjectRepository(PurchaseOrder) private readonly repository: Repository<PurchaseOrder>,
    private readonly dataSource: DataSource,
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
    const alone = pending.length ? await isAloneInCompany(this.dataSource, viewer.organizationId, viewer.userId) : false;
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
        destination: { type: 'purchase_order' as const, id: order.id },
        step: null,
        canDecide: !own,
        blockedReasonKey: own ? OWN_REQUEST_KEY : null,
      };
    });
  }

  async approve(id: string, viewer: ApprovalViewer): Promise<void> {
    await this.ensurePending(id, viewer);
    await this.orders.approve(id, viewer.organizationId, viewer.userId);
  }

  async reject(id: string, viewer: ApprovalViewer, reason: string): Promise<void> {
    await this.ensurePending(id, viewer);
    await this.orders.reject(id, viewer.organizationId, viewer.userId, reason);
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
    @InjectRepository(PurchaseRequisition) private readonly repository: Repository<PurchaseRequisition>,
    private readonly dataSource: DataSource,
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
    const alone = await isAloneInCompany(this.dataSource, viewer.organizationId, viewer.userId);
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
        destination: { type: 'purchase_requisition' as const, id: requisition.id },
        step: null,
        canDecide: !own,
        blockedReasonKey: own ? OWN_REQUEST_KEY : null,
      };
    });
  }

  async approve(id: string, viewer: ApprovalViewer): Promise<void> {
    await this.requisitions.approve(id, viewer.organizationId, viewer.userId);
  }

  async reject(id: string, viewer: ApprovalViewer, reason: string): Promise<void> {
    await this.requisitions.reject(id, viewer.organizationId, viewer.userId, reason);
  }

  /** The requesters' names only — the inbox shows who asked, nothing else about them. */
  private async requesterNames(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows: Array<{ id: string; name: string }> = await this.dataSource.query(
      `SELECT id, TRIM(CONCAT("firstName", ' ', "lastName")) AS name FROM users WHERE id = ANY($1)`,
      [ids],
    );
    return new Map(rows.map((row) => [row.id, row.name]));
  }
}
