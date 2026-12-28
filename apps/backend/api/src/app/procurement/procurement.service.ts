import { UnitConversionPort } from '../inventory/contracts/unit-conversion.contract';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { PurchaseRequisition } from './entities/purchase-requisition.entity';
import { PurchaseRequisitionLine } from './entities/purchase-requisition-line.entity';
import { CreatePurchaseRequisitionDto } from './dto/create-purchase-requisition.dto';
import { UpdatePurchaseRequisitionDto } from './dto/update-purchase-requisition.dto';
import { BadRequestError, ForbiddenError, NotFoundError } from '../i18n/localized.exception';
import { Page, resolvePaging, toPage } from '../common/pagination';
import { allocateDocumentNumber, DOCUMENT_SEQUENCE_SCOPE } from '../shared/numbering/document-numbers';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { lineAmount, sameAmount, sumInCurrency } from '../common/money';
import { canTransition, PurchaseRequisitionStatus } from '@virtex/shared/types';
import { REQUISITION_LIFECYCLE } from './procurement-lifecycles';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { announce } from '../common/events/domain-event';
import { BUSINESS_EVENTS } from '../contracts/business-events/business-events.contract';
import { PERMISSIONS } from '../shared/permissions';
import { ForApproval, OWN_REQUEST_KEY, isOwnToApprove } from './own-document.rule';
import { organizationBaseCurrency } from '../organizations/contracts/base-currency.contract';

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
    @InjectRepository(PurchaseRequisition)
    private readonly requisitionRepository: Repository<PurchaseRequisition>,
    private readonly dataSource: DataSource,
    /** The unit each line is requested in must convert to the product's stock unit (INV-14). */
    private readonly units: UnitConversionPort,
    /** Who must approve, and who asked, are told (QA B-02). */
    private readonly events: EventEmitter2,
  ) {}

  /** Who decides hears that it waits for them. After the commit, like the decision. */
  private announceRequested(requisition: PurchaseRequisition): void {
    announce(this.events, BUSINESS_EVENTS.APPROVAL_REQUESTED, {
      ...this.asRequest(requisition),
      actorUserId: requisition.requestedByUserId ?? null,
      amount: Number(requisition.totalAmount ?? 0),
      permission: PERMISSIONS.PROCUREMENT_APPROVE,
    });
  }

  /** Whoever asked hears how it ended. */
  private announceDecided(requisition: PurchaseRequisition, decision: 'APPROVED' | 'REJECTED', actorUserId: string): void {
    announce(this.events, BUSINESS_EVENTS.APPROVAL_DECIDED, {
      ...this.asRequest(requisition),
      actorUserId,
      decision,
      reason: requisition.rejectionReason ?? null,
    });
  }

  private asRequest(requisition: PurchaseRequisition) {
    return {
      organizationId: requisition.organizationId,
      requestId: requisition.id,
      documentType: 'PURCHASE_REQUISITION',
      documentId: requisition.id,
      reference: requisition.number,
      requestedByUserId: requisition.requestedByUserId ?? null,
    };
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

  /** The requisition with the reason this person cannot approve it, if there is one. */
  async forApproval(requisition: PurchaseRequisition, viewerId: string): Promise<ForApproval<PurchaseRequisition>> {
    const own =
      requisition.status === PurchaseRequisitionStatus.PENDING_APPROVAL &&
      (await isOwnToApprove(this.dataSource, requisition.organizationId, requisition.requestedByUserId, viewerId));
    return Object.assign(requisition, { approvalBlockedKey: own ? OWN_REQUEST_KEY : null });
  }

  async create(
    dto: CreatePurchaseRequisitionDto,
    organizationId: string,
    requestedByUserId: string,
  ): Promise<PurchaseRequisition> {
    return this.dataSource.transaction(async (manager) => {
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
    return this.dataSource.transaction(async (manager) => {
      const requisition = await this.findOneWithManager(manager, id, organizationId);
      if (requisition.status !== PurchaseRequisitionStatus.DRAFT) {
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
    const requisition = await this.transition(id, organizationId, PurchaseRequisitionStatus.PENDING_APPROVAL);
    this.announceRequested(requisition);
    return requisition;
  }

  async approve(
    id: string,
    organizationId: string,
    actorUserId: string,
  ): Promise<PurchaseRequisition> {
    const approved = await this.transition(id, organizationId, PurchaseRequisitionStatus.APPROVED, async (requisition, manager) => {
      // Never your own (QA A-11, as for orders in M-08): a requester approving their own request is
      // no control at all. A one-person company has nobody else to ask, so the rule applies only
      // while the organization has another member.
      if (await isOwnToApprove(manager, organizationId, requisition.requestedByUserId, actorUserId)) {
        throw new ForbiddenError('procurement.cannot_approve_own_requisition');
      }
      requisition.decidedByUserId = actorUserId;
      requisition.decidedAt = new Date();
      requisition.rejectionReason = null;
    });
    this.announceDecided(approved, 'APPROVED', actorUserId);
    return approved;
  }

  async reject(
    id: string,
    organizationId: string,
    actorUserId: string,
    reason: string,
  ): Promise<PurchaseRequisition> {
    const rejected = await this.transition(id, organizationId, PurchaseRequisitionStatus.REJECTED, (requisition) => {
      requisition.decidedByUserId = actorUserId;
      requisition.decidedAt = new Date();
      requisition.rejectionReason = reason;
    });
    this.announceDecided(rejected, 'REJECTED', actorUserId);
    return rejected;
  }

  /** Send a rejected or in-review requisition back to its author to change. */
  reopen(id: string, organizationId: string): Promise<PurchaseRequisition> {
    return this.transition(id, organizationId, PurchaseRequisitionStatus.DRAFT, (requisition) => {
      requisition.decidedByUserId = null;
      requisition.decidedAt = null;
    });
  }

  async remove(id: string, organizationId: string): Promise<void> {
    const requisition = await this.findOne(id, organizationId);
    // Only a draft disappears. Once it has been through an approver it is part of the record of
    // what the business decided, and deleting it erases their decision along with it.
    if (requisition.status !== PurchaseRequisitionStatus.DRAFT) {
      throw new BadRequestError('procurement.requisition_status_cannot_deleted_part_record', {
        status: requisition.status,
      });
    }
    await this.requisitionRepository.delete({ id, organizationId });
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  /** Used by the orders service when a requisition becomes an order. */
  async markConverted(
    manager: EntityManager,
    requisitionId: string,
    organizationId: string,
    purchaseOrderId: string,
  ): Promise<void> {
    const requisition = await this.findOneWithManager(manager, requisitionId, organizationId);
    this.assertTransition(requisition.status, PurchaseRequisitionStatus.CONVERTED_TO_PO);
    requisition.status = PurchaseRequisitionStatus.CONVERTED_TO_PO;
    requisition.purchaseOrderId = purchaseOrderId;
    await manager.save(requisition);
  }

  private async transition(
    id: string,
    organizationId: string,
    to: PurchaseRequisitionStatus,
    mutate?: (requisition: PurchaseRequisition, manager: EntityManager) => void | Promise<void>,
  ): Promise<PurchaseRequisition> {
    return this.dataSource.transaction(async (manager) => {
      const requisition = await this.findOneWithManager(manager, id, organizationId);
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
    // Its own unit, else the product's purchase unit, else its stock unit; one that does not
    // convert is refused here, where it is typed, not when the order is raised (INV-14).
    const units = await this.units.resolve(
      organizationId,
      lines.map((line) => ({ productId: line.productId ?? null, unitOfMeasure: line.unitOfMeasure, purpose: 'purchase' as const })),
    );
    await manager.delete(PurchaseRequisitionLine, { requisitionId: requisition.id });

    // An estimate, in the books' currency and before tax: nobody has quoted it yet.
    const currency = await organizationBaseCurrency(manager, organizationId);
    const total = sumInCurrency(lines.map((line) => lineAmount(line.quantity, line.estimatedUnitPrice ?? 0, currency)), currency);
    const rows = lines.map((line, index) =>
      manager.create(PurchaseRequisitionLine, {
        organizationId,
        requisitionId: requisition.id,
        productId: line.productId ?? null,
        description: line.description,
        quantity: line.quantity,
        estimatedUnitPrice: line.estimatedUnitPrice ?? 0,
        unitOfMeasure: units[index].unitOfMeasure,
        sortOrder: index,
      }),
    );
    await manager.save(rows);

    // `update`, not `save`: the entity in hand still carries the *old* lines in its relation, and
    // `cascade: true` would try to re-insert them alongside the ones just written.
    if (!sameAmount(requisition.totalAmount, total, currency)) {
      requisition.totalAmount = total;
      await manager.update(PurchaseRequisition, { id: requisition.id }, { totalAmount: total });
    }
  }

  private async nextNumber(manager: EntityManager, organizationId: string): Promise<string> {
    // The year of the company's own today: on the evening of 31 December west of Greenwich the
    // server's clock is already in the new year.
    const today = await organizationToday(manager, organizationId);
    return allocateDocumentNumber(
      manager,
      organizationId,
      DOCUMENT_SEQUENCE_SCOPE.PURCHASE_REQUISITION,
      'REQ',
      Number(today.slice(0, 4)),
    );
  }
}
