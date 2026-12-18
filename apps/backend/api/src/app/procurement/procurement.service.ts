import { Injectable, Logger, Optional } from '@nestjs/common';
import { EntityManager, Repository } from 'typeorm';
import {
  PurchaseRequisition,
  PurchaseRequisitionStatus,
} from './entities/purchase-requisition.entity';
import { PurchaseRequisitionLine } from './entities/purchase-requisition-line.entity';
import { CreatePurchaseRequisitionDto } from './dto/create-purchase-requisition.dto';
import { UpdatePurchaseRequisitionDto } from './dto/update-purchase-requisition.dto';
import { BadRequestError, ForbiddenError, NotFoundError } from '../i18n/localized.exception';
import { Page, resolvePaging, toPage } from '../common/pagination';
import { DocumentNumbering } from '../contracts/document-numbering/document-numbering.contract';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { roundAmount, toCents } from '../common/money';
import { canTransition, isEditable } from '@virtex/shared/types';
import { REQUISITION_LIFECYCLE } from './procurement-lifecycles';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { APPROVAL_DECIDED, APPROVAL_REQUESTED, ApprovalDecidedEvent, ApprovalRequestedEvent } from '../workflows/events/approval.events';
import { PERMISSIONS } from '../shared/permissions';
import { assertExpectedVersion } from '../shared/concurrency/expected-version';
import { lockRow } from '../shared/concurrency/row-lock';
import { InjectTenantRepository, TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

/**
 * Purchase requisitions: somebody in the business asking to buy something.
 *
 * ## What this was
 *
 * A register of numbers. The entity carried a number, a requester, a status and a total, and
 * nothing that said what anybody wanted to buy — so a requisition could not be approved on its
 * merits, turned into an order, or matched against what arrived. The client screen did not call it
 * at all: it listed three requisitions invented in the browser, `REQ-001 Ana Pérez IT $2,500.00`
 * and two more, the same three for every tenant of the product.
 *
 * Requisitions now carry lines, are numbered by the server, total themselves from those lines, and
 * move through a stated lifecycle with the decision recorded — who approved it, when, and on
 * rejection why.
 */
@Injectable()
export class ProcurementService {
  private readonly logger = new Logger(ProcurementService.name);

  constructor(
    @InjectTenantRepository(PurchaseRequisition)
    private readonly requisitionRepository: Repository<PurchaseRequisition>,
    private readonly db: TenantUnitOfWork,
    /** Every document number comes from its series (ARQ-04). */
    private readonly numberSeries: DocumentNumbering,
    /** Who must approve, and who asked, are told (QA B-02). Optional for hand-built suites. */
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  /** Published after the transaction has committed, by the caller that owns it. */
  private announce(
    requisition: PurchaseRequisition,
    outcome: 'REQUESTED' | 'APPROVED' | 'REJECTED',
    actorUserId?: string,
  ): void {
    const base = {
      organizationId: requisition.organizationId,
      requestId: requisition.id,
      documentType: 'PURCHASE_REQUISITION',
      documentId: requisition.id,
      reference: requisition.number,
      requestedByUserId: requisition.requestedByUserId ?? null,
    };
    if (outcome === 'REQUESTED') {
      const event: ApprovalRequestedEvent = {
        ...base,
        amount: Number(requisition.totalAmount ?? 0),
        permission: PERMISSIONS.PROCUREMENT_APPROVE,
      };
      this.events?.emit(APPROVAL_REQUESTED, event);
      return;
    }
    const event: ApprovalDecidedEvent = {
      ...base,
      decision: outcome,
      actorUserId: actorUserId ?? '',
      reason: requisition.rejectionReason ?? null,
    };
    this.events?.emit(APPROVAL_DECIDED, event);
  }

  async findAll(
    organizationId: string,
    query: { page?: number; pageSize?: number; status?: PurchaseRequisitionStatus } = {},
  ): Promise<Page<PurchaseRequisition>> {
    const paging = resolvePaging(query.page, query.pageSize);
    const [rows, total] = await this.requisitionRepository.findAndCount({
      where: { organizationId, ...(query.status ? { status: query.status } : {}) },
      relations: ['lines'],
      order: { createdAt: 'DESC' },
      skip: paging.skip,
      take: paging.take,
    });
    return toPage(rows, total, paging);
  }

  async findOne(id: string, organizationId: string): Promise<PurchaseRequisition> {
    const requisition = await this.requisitionRepository.findOne({
      where: { id, organizationId },
      relations: ['lines', 'lines.product'],
    });
    if (!requisition) {
      throw new NotFoundError('procurement.requisition_not_found', { id });
    }
    return requisition;
  }

  async create(
    dto: CreatePurchaseRequisitionDto,
    organizationId: string,
    requestedByUserId: string,
  ): Promise<PurchaseRequisition> {
    return this.db.transaction(async (manager) => {
      const requisition = manager.create(PurchaseRequisition, {
        organizationId,
        requestedByUserId,
        number: await this.nextNumber(manager, organizationId),
        status: PurchaseRequisitionStatus.DRAFT,
        requiredDate: dto.requiredDate ?? null,
        notes: dto.notes ?? null,
        totalAmount: 0,
      } as Partial<PurchaseRequisition>);

      const saved = await manager.save(requisition);
      await this.replaceLines(manager, saved, dto.lines, organizationId);
      return this.findOneWithManager(manager, saved.id, organizationId);
    });
  }

  /**
   * Edit a requisition that has not yet been submitted.
   *
   * A document under review cannot change under the reviewer: an approver who agrees to one thing
   * and finds they authorised another has no reason to trust the approval queue again.
   */
  async update(
    id: string,
    dto: UpdatePurchaseRequisitionDto,
    organizationId: string,
  ): Promise<PurchaseRequisition> {
    return this.db.transaction(async (manager) => {
      const requisition = await this.lockAndLoad(manager, id, organizationId);
      // What may be edited is declared on the lifecycle, the rule the screen reads too.
      if (!isEditable(REQUISITION_LIFECYCLE, requisition.status)) {
        throw new BadRequestError('procurement.requisition_not_editable', {
          status: requisition.status,
        });
      }

      if (dto.requiredDate !== undefined) requisition.requiredDate = dto.requiredDate;
      if (dto.notes !== undefined) requisition.notes = dto.notes;
      await manager.save(requisition);

      if (dto.lines) {
        await this.replaceLines(manager, requisition, dto.lines, organizationId);
      }
      return this.findOneWithManager(manager, id, organizationId);
    });
  }

  /** Send it for approval. */
  async submit(id: string, organizationId: string): Promise<PurchaseRequisition> {
    const requisition = await this.transition(id, organizationId, PurchaseRequisitionStatus.PENDING_APPROVAL, {});
    this.announce(requisition, 'REQUESTED');
    return requisition;
  }

  /** `expectedVersion`: the version the approver read; refused if it has changed since (QA-003). */
  async approve(
    id: string,
    organizationId: string,
    actorUserId: string,
    expectedVersion?: number,
  ): Promise<PurchaseRequisition> {
    const approved = await this.transition(id, organizationId, PurchaseRequisitionStatus.APPROVED, { expectedVersion }, async (requisition, manager) => {
      // Never your own (QA A-11, as for orders in M-08): a requester approving their own request is
      // no control at all. A one-person company has nobody else to ask, so the rule applies only
      // while the organization has another member.
      if (requisition.requestedByUserId === actorUserId) {
        const others: Array<{ count: string }> = await manager.query(
          'SELECT COUNT(*)::int AS count FROM user_organizations WHERE organization_id = $1 AND user_id <> $2',
          [organizationId, actorUserId],
        );
        if (Number(others[0]?.count ?? 0) > 0) {
          throw new ForbiddenError('procurement.cannot_approve_own_requisition');
        }
      }
      requisition.decidedByUserId = actorUserId;
      requisition.decidedAt = new Date();
      requisition.rejectionReason = null;
    });
    this.announce(approved, 'APPROVED', actorUserId);
    return approved;
  }

  async reject(
    id: string,
    organizationId: string,
    actorUserId: string,
    reason: string,
    expectedVersion?: number,
  ): Promise<PurchaseRequisition> {
    const rejected = await this.transition(id, organizationId, PurchaseRequisitionStatus.REJECTED, { expectedVersion }, (requisition) => {
      requisition.decidedByUserId = actorUserId;
      requisition.decidedAt = new Date();
      requisition.rejectionReason = reason;
    });
    this.announce(rejected, 'REJECTED', actorUserId);
    return rejected;
  }

  /** Send a rejected or in-review requisition back to its author to change. */
  reopen(id: string, organizationId: string): Promise<PurchaseRequisition> {
    return this.transition(id, organizationId, PurchaseRequisitionStatus.DRAFT, {}, (requisition) => {
      requisition.decidedByUserId = null;
      requisition.decidedAt = null;
    });
  }

  async remove(id: string, organizationId: string): Promise<void> {
    const requisition = await this.findOne(id, organizationId);
    // Only a draft disappears. Once it has been through an approver it is part of the record of
    // what the business decided, and deleting it erases their decision along with it.
    if (!isEditable(REQUISITION_LIFECYCLE, requisition.status)) {
      throw new BadRequestError('procurement.requisition_status_cannot_deleted_part_record', {
        status: requisition.status,
      });
    }
    await this.requisitionRepository.delete({ id, organizationId });
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  /**
   * Lock a requisition that is about to become an order, and refuse now — before the order is
   * created — if it cannot become one. Call `markConverted` in the same transaction afterwards.
   */
  async claimForConversion(manager: EntityManager, requisitionId: string, organizationId: string): Promise<PurchaseRequisition> {
    const requisition = await this.lockAndLoad(manager, requisitionId, organizationId);
    this.assertTransition(requisition.status, PurchaseRequisitionStatus.CONVERTED_TO_PO);
    return requisition;
  }

  /** Used by the orders service when a requisition becomes an order. */
  async markConverted(
    manager: EntityManager,
    requisitionId: string,
    organizationId: string,
    purchaseOrderId: string,
  ): Promise<void> {
    const requisition = await this.lockAndLoad(manager, requisitionId, organizationId);
    this.assertTransition(requisition.status, PurchaseRequisitionStatus.CONVERTED_TO_PO);
    requisition.status = PurchaseRequisitionStatus.CONVERTED_TO_PO;
    requisition.purchaseOrderId = purchaseOrderId;
    await manager.save(requisition);
  }

  private async transition(
    id: string,
    organizationId: string,
    to: PurchaseRequisitionStatus,
    options: { expectedVersion?: number },
    mutate?: (requisition: PurchaseRequisition, manager: EntityManager) => void | Promise<void>,
  ): Promise<PurchaseRequisition> {
    return this.db.transaction(async (manager) => {
      const requisition = await this.lockAndLoad(manager, id, organizationId);
      assertExpectedVersion(requisition, options.expectedVersion, { number: requisition.number });
      this.assertTransition(requisition.status, to);
      // The rule is checked against the state BEFORE it changes, so a refused approval leaves the
      // requisition exactly where it was.
      await mutate?.(requisition, manager);
      requisition.status = to;
      await manager.save(requisition);
      this.logger.log(`Requisición ${requisition.number} → ${to}.`);
      return this.findOneWithManager(manager, id, organizationId);
    });
  }

  /**
   * La tabla de transiciones vivía aquí dentro, y por eso la pantalla que muestra una requisición
   * no podía decir qué venía después sin volver a escribirla. Ahora la regla está declarada en
   * `procurement-lifecycles.ts` y la leen los dos: esto para rechazar lo ilegal, la interfaz para
   * dibujar el recorrido.
   */
  private assertTransition(from: PurchaseRequisitionStatus, to: PurchaseRequisitionStatus): void {
    if (!canTransition(REQUISITION_LIFECYCLE, from, to)) {
      throw new BadRequestError('procurement.requisition_cannot_move_from_from', { from, to });
    }
  }

  /** The requisition, its row locked for a change that depends on what it says now (`lockRow`). */
  private async lockAndLoad(manager: EntityManager, id: string, organizationId: string): Promise<PurchaseRequisition> {
    if (!(await lockRow(manager, PurchaseRequisition, { id, organizationId }))) {
      throw new NotFoundError('procurement.requisition_not_found', { id });
    }
    return this.findOneWithManager(manager, id, organizationId);
  }

  private async findOneWithManager(
    manager: EntityManager,
    id: string,
    organizationId: string,
  ): Promise<PurchaseRequisition> {
    const requisition = await manager.findOne(PurchaseRequisition, {
      where: { id, organizationId },
      relations: ['lines', 'lines.product'],
    });
    if (!requisition) {
      throw new NotFoundError('procurement.requisition_not_found', { id });
    }
    return requisition;
  }

  /**
   * Replace the lines wholesale and recompute the total.
   *
   * Wholesale rather than diffed: the form sends what the document should now say, and reconciling
   * that against what it used to say — deciding which line is "the same line" renamed — is a
   * guess. Deleting and reinserting is the honest reading of "this is the document now".
   */
  private async replaceLines(
    manager: EntityManager,
    requisition: PurchaseRequisition,
    lines: CreatePurchaseRequisitionDto['lines'],
    organizationId: string,
  ): Promise<void> {
    await manager.delete(PurchaseRequisitionLine, { requisitionId: requisition.id });

    let total = 0;
    const rows = lines.map((line, index) => {
      const amount = roundAmount(line.quantity * (line.estimatedUnitPrice ?? 0));
      total = roundAmount(total + amount);
      return manager.create(PurchaseRequisitionLine, {
        organizationId,
        requisitionId: requisition.id,
        productId: line.productId ?? null,
        description: line.description,
        quantity: line.quantity,
        estimatedUnitPrice: line.estimatedUnitPrice ?? 0,
        unitOfMeasure: line.unitOfMeasure ?? 'UND',
        sortOrder: index,
      });
    });
    await manager.save(rows);

    // `update`, not `save`: the entity in hand still carries the *old* lines in its relation, and
    // `cascade: true` would try to re-insert them alongside the ones just written.
    if (toCents(requisition.totalAmount) !== toCents(total)) {
      requisition.totalAmount = total;
      await manager.update(PurchaseRequisition, { id: requisition.id }, { totalAmount: total });
    }
  }

  private async nextNumber(manager: EntityManager, organizationId: string): Promise<string> {
    // The year of the company's own today: on the evening of 31 December west of Greenwich the
    // server's clock is already in the new year.
    const today = await organizationToday(manager, organizationId);
    return this.numberSeries.allocate(manager, organizationId, 'PURCHASE_REQUISITION', { year: Number(today.slice(0, 4)) });
  }
}
