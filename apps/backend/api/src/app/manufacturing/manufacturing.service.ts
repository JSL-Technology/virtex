import { normaliseDocumentLots } from '../inventory/contracts/stock-lots.contract';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { EntityManager, Repository } from 'typeorm';
import { ProductionOrder, ProductionStatus } from './entities/production-order.entity';
import { ProductionOrderComponent } from './entities/production-order-component.entity';
import { ProductionReport } from './entities/production-report.entity';
import { BillOfMaterial } from './entities/bill-of-material.entity';
import { BillOfMaterialItem } from './entities/bill-of-material-item.entity';
import { WorkCenter } from './entities/work-center.entity';
import { CreateProductionOrderDto } from './dto/create-production-order.dto';
import { UpdateProductionOrderDto } from './dto/update-production-order.dto';
import { ReportProductionDto } from './dto/report-production.dto';
import { CancelProductionOrderDto } from './dto/cancel-production-order.dto';
import { CreateWorkCenterDto } from './dto/create-work-center.dto';
import { UpdateWorkCenterDto } from './dto/update-work-center.dto';
import { CreateBillOfMaterialDto } from './dto/create-bill-of-material.dto';
import { UpdateBillOfMaterialDto } from './dto/update-bill-of-material.dto';
import { BadRequestError, ConflictError, NotFoundError } from '../i18n/localized.exception';
import { assertNotInUse } from '../common/database/dependents';
import { Page, resolvePaging, toPage } from '../common/pagination';
import { assertTenantOwns } from '../shared/tenancy/tenant-ownership';
import { roundAmount } from '../common/money';
import { ProductionStockPort } from '../inventory/contracts/production-stock.contract';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';

/**
 * Six decimals, the scale of component quantities (`numeric(18,6)`), rounded as `common/money`
 * rounds every figure: half away from zero, on the decimal the double meant (A-01).
 */
const round6 = (value: number): number => roundAmount(value, 6);

/** Released to the floor: output may be reported against it. */
const ON_THE_FLOOR: ReadonlyArray<ProductionStatus> = [ProductionStatus.RELEASED, ProductionStatus.IN_PROGRESS];
/** Nothing more happens to it. */
const CLOSED: ReadonlyArray<ProductionStatus> = [ProductionStatus.COMPLETED, ProductionStatus.CANCELLED];
/** What an order is planned as: fixed once it is released, because the floor works from it. */
const PLAN_FIELDS = ['orderNumber', 'productId', 'billOfMaterialId', 'quantityPlanned'] as const;

/**
 * Manufacturing master data and production orders.
 *
 * ## Why every method takes the tenant
 *
 * This service used to be `findAllOrders() { return this.repo.find(); }` and
 * `createOrder(data: any) { return this.repo.save(data); }`. The first returned **every tenant's**
 * production orders to any authenticated user holding `manufacturing:view` — a cross-tenant read,
 * and the only `Repository.find()` in the backend over a tenant-scoped table with no `where`. The
 * second saved an unvalidated body verbatim, so the caller chose the `organizationId`.
 *
 * Every query here is now scoped by `organizationId`, the tenant is stamped server-side from the
 * authenticated principal and never read from the request, and reads are paginated. This mirrors
 * the pattern every other tenant-scoped module in the product already follows (see `TaxesService`).
 *
 * ## An order moves through transitions, and the transitions move the goods
 *
 * An order could be PATCHed to `COMPLETED` with a quantity produced, and nothing else happened: no
 * component left the warehouse, the finished good never entered it, the kardex and the ledger never
 * heard of it (audit 2026-11-07, INV-20; reproduced as INV-OP-1). The status and the quantity
 * produced are no longer fields anyone writes; they are what these transitions leave behind:
 *
 *     PLANNED ──release──▶ RELEASED ──output──▶ IN_PROGRESS ──complete──▶ COMPLETED
 *        │                    │                    ▲     │
 *        └──────cancel────────┴──▶ CANCELLED       └─output (again)
 *
 *  - **release** copies the bill of materials onto the order, per unit of output and in each
 *    component's stock unit, so the floor works from what was released — a later edit of the bill
 *    changes the next order, not this one (an order released before the copy existed takes it at its
 *    first output, under the same rules);
 *  - **output** reports what came off the floor: through `ProductionStockPort` the components leave
 *    their warehouse in proportion and at their cost, the finished good enters carrying that value,
 *    and the entry books it — all in the transaction that numbers the report, so a report exists
 *    entirely or not at all. It may be reported several times (partial output);
 *  - **complete** closes an order that produced, short of its plan or beyond it;
 *  - **cancel** calls off one that produced nothing, and keeps why.
 *
 * Each transition locks the order row first, so two of them on one order run one after the other,
 * and an edit of the plan cannot slip in between a release and its copy of the bill.
 */
@Injectable()
export class ManufacturingService {
  constructor(
    @InjectRepository(ProductionOrder)
    private readonly productionOrderRepository: Repository<ProductionOrder>,
    @InjectRepository(BillOfMaterial)
    private readonly bomRepository: Repository<BillOfMaterial>,
    @InjectRepository(BillOfMaterialItem)
    private readonly bomItemRepository: Repository<BillOfMaterialItem>,
    @InjectRepository(WorkCenter)
    private readonly workCenterRepository: Repository<WorkCenter>,
    private readonly productionStock: ProductionStockPort,
  ) {}

  // ── Production orders ────────────────────────────────────────────────────────

  async findAllOrders(
    organizationId: string,
    query: { page?: number; pageSize?: number } = {},
  ): Promise<Page<ProductionOrder>> {
    const paging = resolvePaging(query.page, query.pageSize);
    const [rows, total] = await this.productionOrderRepository.findAndCount({
      where: { organizationId },
      order: { createdAt: 'DESC' },
      skip: paging.skip,
      take: paging.take,
    });
    return toPage(rows, total, paging);
  }

  /** The order with the components it was released with and every report of output against it. */
  async findOneOrder(id: string, organizationId: string): Promise<ProductionOrder> {
    const order = await this.productionOrderRepository.findOne({
      where: { id, organizationId },
      relations: { components: true, reports: true },
      order: { components: { lineNumber: 'ASC' }, reports: { sequence: 'ASC' } },
    });
    if (!order) {
      throw new NotFoundError('manufacturing.production_order_not_found', { id });
    }
    return order;
  }

  async createOrder(
    dto: CreateProductionOrderDto,
    organizationId: string,
  ): Promise<ProductionOrder> {
    await this.assertOrderReferences(this.productionOrderRepository.manager, dto, organizationId);
    // Field by field, never the body spread: the status and the quantity produced start where the
    // entity starts them, whatever the body carried.
    const order = this.productionOrderRepository.create({
      organizationId,
      orderNumber: dto.orderNumber,
      productId: dto.productId,
      billOfMaterialId: dto.billOfMaterialId,
      quantityPlanned: dto.quantityPlanned,
      ...(dto.startDate !== undefined ? { startDate: new Date(dto.startDate) } : {}),
      ...(dto.endDate !== undefined ? { endDate: new Date(dto.endDate) } : {}),
    });
    return this.productionOrderRepository.save(order);
  }

  /**
   * Every id an order or a bill of materials names must be this organization's (audit 2026-10-31,
   * MFG-02: a BOM component and an order product of another tenant were accepted), and the bill an
   * order names must be the bill of the product it makes.
   */
  private async assertOrderReferences(
    manager: EntityManager,
    dto: { productId?: string; billOfMaterialId?: string },
    organizationId: string,
    current?: Pick<ProductionOrder, 'productId' | 'billOfMaterialId'>,
  ): Promise<void> {
    await assertTenantOwns(manager, 'products', dto.productId, organizationId, { field: 'productId' });
    await assertTenantOwns(manager, BillOfMaterial, dto.billOfMaterialId, organizationId, { field: 'billOfMaterialId' });
    const productId = dto.productId ?? current?.productId;
    const billOfMaterialId = dto.billOfMaterialId ?? current?.billOfMaterialId;
    if (!productId || !billOfMaterialId) return;
    const bom = await manager.findOne(BillOfMaterial, {
      where: { id: billOfMaterialId, organizationId },
      select: ['id', 'productId'],
    });
    if (bom && bom.productId !== productId) {
      throw new BadRequestError('manufacturing.bom_for_another_product');
    }
  }

  private async assertBomReferences(
    dto: { productId?: string; items?: Array<{ componentProductId: string }> },
    organizationId: string,
  ): Promise<void> {
    const manager = this.bomRepository.manager;
    const components = (dto.items ?? []).map((item) => item.componentProductId);
    if (dto.productId && components.includes(dto.productId)) {
      throw new BadRequestError('manufacturing.bom_component_is_finished_product');
    }
    await assertTenantOwns(manager, 'products', [dto.productId, ...components], organizationId, { field: 'items' });
  }

  /**
   * The plan — number, product, bill, quantity — is edited while the order is planned; the dates
   * until it is closed. The status and the quantity produced never: the DTO refuses them by name.
   */
  async updateOrder(
    id: string,
    dto: UpdateProductionOrderDto,
    organizationId: string,
  ): Promise<ProductionOrder> {
    await this.productionOrderRepository.manager.transaction(async (manager) => {
      const order = await this.lockOrder(manager, id, organizationId);
      if (CLOSED.includes(order.status)) {
        throw new ConflictError('manufacturing.order_closed', { status: order.status });
      }
      if (order.status !== ProductionStatus.PLANNED && PLAN_FIELDS.some((field) => dto[field] !== undefined)) {
        throw new ConflictError('manufacturing.order_plan_fixed_once_released', { status: order.status });
      }
      await this.assertOrderReferences(manager, dto, organizationId, order);
      if (dto.orderNumber !== undefined) order.orderNumber = dto.orderNumber;
      if (dto.productId !== undefined) order.productId = dto.productId;
      if (dto.billOfMaterialId !== undefined) order.billOfMaterialId = dto.billOfMaterialId;
      if (dto.quantityPlanned !== undefined) order.quantityPlanned = dto.quantityPlanned;
      if (dto.startDate !== undefined) order.startDate = new Date(dto.startDate);
      if (dto.endDate !== undefined) order.endDate = new Date(dto.endDate);
      await manager.save(order);
    });
    return this.findOneOrder(id, organizationId);
  }

  /**
   * PLANNED → RELEASED: the bill of materials is copied onto the order.
   *
   * The bill is the one the order names, or else the product's only active bill. Its lines become
   * the order's components, each component once and in its stock unit: `ProductionStockPort`
   * converts a line stated in another unit of the same kind or in one of the component's
   * packagings, and refuses one that does not convert (INV-14). Nothing moves yet: stock is
   * issued when output is reported, in proportion to what was made.
   */
  async releaseOrder(id: string, organizationId: string): Promise<ProductionOrder> {
    await this.productionOrderRepository.manager.transaction(async (manager) => {
      const order = await this.lockOrder(manager, id, organizationId);
      if (order.status !== ProductionStatus.PLANNED) {
        throw new ConflictError('manufacturing.order_not_planned', { status: order.status });
      }
      await this.snapshotComponents(manager, order, organizationId);
      order.status = ProductionStatus.RELEASED;
      order.releasedAt = new Date();
      await manager.save(order);
    });
    return this.findOneOrder(id, organizationId);
  }

  /**
   * Output off the floor: the components leave stock in proportion, the finished good enters it.
   *
   * Numbered within the order (`<order number>/<n>`), under the order's lock so two reports never
   * share a number. Refused with nothing moved when a warehouse does not hold enough of a component
   * or the company has no inventory account to book the run against (see `ProductionStockPort`).
   */
  async reportOutput(
    id: string,
    dto: ReportProductionDto,
    organizationId: string,
    actorUserId: string | null,
  ): Promise<ProductionOrder> {
    await this.productionOrderRepository.manager.transaction(async (manager) => {
      const order = await this.lockOrder(manager, id, organizationId);
      if (!ON_THE_FLOOR.includes(order.status)) {
        throw new ConflictError('manufacturing.order_not_on_the_floor', { status: order.status });
      }
      const snapshot = await manager.find(ProductionOrderComponent, {
        where: { productionOrderId: order.id, organizationId },
        order: { lineNumber: 'ASC' },
      });
      // An order released before production reports existed (ProductionReporting1790150000000)
      // has no snapshot; it takes it at its first report, under the rules of a release. Every
      // order released since has one: a release without components is refused.
      const components = snapshot.length > 0 ? snapshot : await this.snapshotComponents(manager, order, organizationId);
      const quantity = roundAmount(dto.quantity);
      const last = await manager.maximum(ProductionReport, 'sequence', { productionOrderId: order.id, organizationId });
      const sequence = Number(last ?? 0) + 1;
      const reportId = randomUUID();

      const run = await this.productionStock.recordProduction(
        manager,
        organizationId,
        {
          reference: `${order.orderNumber}/${sequence}`,
          sourceId: reportId,
          date: await organizationToday(manager, organizationId),
          finishedProductId: order.productId,
          quantity,
          warehouseId: dto.warehouseId ?? null,
          componentsWarehouseId: dto.componentsWarehouseId ?? null,
          components: components.map((component) => ({
            productId: component.componentProductId,
            quantity: round6(component.quantityPerUnit * quantity),
            lots: normaliseDocumentLots(dto.componentLots?.find((named) => named.productId === component.componentProductId)?.lots),
          })),
          outputLots: normaliseDocumentLots(dto.outputLots),
        },
        actorUserId,
      );

      await manager.insert(ProductionReport, {
        id: reportId,
        organizationId,
        productionOrderId: order.id,
        sequence,
        quantity,
        warehouseId: run.warehouseId,
        componentsWarehouseId: run.componentsWarehouseId,
        materialValue: run.materialValue,
        unitCost: run.unitCost,
        journalEntryId: run.journalEntryId,
        reportedBy: actorUserId,
        outputLots: run.outputLots.length ? [...run.outputLots] : null,
      });

      const issued = new Map(run.issued.map((line) => [line.productId, line]));
      for (const component of components) {
        const line = issued.get(component.componentProductId);
        if (!line) continue;
        component.quantityIssued = round6(component.quantityIssued + line.quantity);
        component.valueIssued = roundAmount(component.valueIssued + line.value);
      }
      await manager.save(ProductionOrderComponent, components);

      order.quantityProduced = roundAmount(Number(order.quantityProduced ?? 0) + quantity);
      order.status = ProductionStatus.IN_PROGRESS;
      await manager.save(order);
    });
    return this.findOneOrder(id, organizationId);
  }

  /** IN_PROGRESS → COMPLETED: closes an order that produced — short of its plan or beyond it. */
  async completeOrder(id: string, organizationId: string): Promise<ProductionOrder> {
    await this.productionOrderRepository.manager.transaction(async (manager) => {
      const order = await this.lockOrder(manager, id, organizationId);
      if (order.status === ProductionStatus.RELEASED) {
        throw new ConflictError('manufacturing.order_without_output_cancel_instead');
      }
      if (order.status !== ProductionStatus.IN_PROGRESS) {
        throw new ConflictError('manufacturing.order_not_on_the_floor', { status: order.status });
      }
      order.status = ProductionStatus.COMPLETED;
      order.completedAt = new Date();
      await manager.save(order);
    });
    return this.findOneOrder(id, organizationId);
  }

  /**
   * PLANNED or RELEASED → CANCELLED, with the reason. An order that reported output has moved
   * goods and booked them: it is completed — short of its plan — not cancelled.
   */
  async cancelOrder(
    id: string,
    dto: CancelProductionOrderDto,
    organizationId: string,
  ): Promise<ProductionOrder> {
    await this.productionOrderRepository.manager.transaction(async (manager) => {
      const order = await this.lockOrder(manager, id, organizationId);
      if (order.status === ProductionStatus.IN_PROGRESS || Number(order.quantityProduced ?? 0) > 0) {
        throw new ConflictError('manufacturing.order_with_output_complete_instead');
      }
      if (order.status !== ProductionStatus.PLANNED && order.status !== ProductionStatus.RELEASED) {
        throw new ConflictError('manufacturing.order_closed', { status: order.status });
      }
      order.status = ProductionStatus.CANCELLED;
      order.cancelledAt = new Date();
      order.cancellationReason = dto.reason;
      await manager.save(order);
    });
    return this.findOneOrder(id, organizationId);
  }

  /**
   * A production order is deleted only while it is still a plan.
   *
   * Once released it has been handed to the floor — material may have been issued, time booked,
   * output reported — and from then on it is cancelled or completed, never erased: that is the
   * rule in every MRP system, because the order is what the consumption and the output hang off.
   * A cancelled order that produced nothing may still be tidied away.
   */
  async removeOrder(id: string, organizationId: string): Promise<void> {
    await this.productionOrderRepository.manager.transaction(async (manager) => {
      const order = await this.lockOrder(manager, id, organizationId);
      const deletable =
        (order.status === ProductionStatus.PLANNED || order.status === ProductionStatus.CANCELLED) &&
        Number(order.quantityProduced ?? 0) === 0;
      if (!deletable) {
        throw new ConflictError('manufacturing.order_started_cancel_instead', { status: order.status });
      }
      await manager.delete(ProductionOrder, { id, organizationId });
    });
  }

  /** The order row, locked for the rest of the transaction: transitions on one order queue up. */
  private async lockOrder(manager: EntityManager, id: string, organizationId: string): Promise<ProductionOrder> {
    const order = await manager.findOne(ProductionOrder, {
      where: { id, organizationId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!order) {
      throw new NotFoundError('manufacturing.production_order_not_found', { id });
    }
    return order;
  }

  /**
   * What one unit of the order consumes, fixed when it goes to the floor: the lines of its bill, in
   * the bill's order, in each component's stock unit. Later edits to the bill do not reach an order
   * already on the floor. Records the bill on the order (saved with it by the caller).
   */
  private async snapshotComponents(
    manager: EntityManager,
    order: ProductionOrder,
    organizationId: string,
  ): Promise<ProductionOrderComponent[]> {
    const bom = await this.billToRelease(manager, order, organizationId);
    const lines = [...(bom.items ?? [])]
      .sort((a, b) => a.lineNumber - b.lineNumber)
      .map((item) => ({
        productId: item.componentProductId,
        quantity: Number(item.quantity),
        unitOfMeasureId: item.unitOfMeasureId ?? null,
      }));
    if (lines.some((line) => line.productId === order.productId)) {
      throw new BadRequestError('manufacturing.bom_component_is_finished_product');
    }
    const components = await this.productionStock.componentsInStockUnits(manager, organizationId, lines);
    if (components.length === 0) {
      throw new BadRequestError('manufacturing.bom_has_no_components', { name: bom.name });
    }
    order.billOfMaterialId = bom.id;
    return manager.save(
      ProductionOrderComponent,
      components.map((component, index) =>
        manager.create(ProductionOrderComponent, {
          organizationId,
          productionOrderId: order.id,
          componentProductId: component.productId,
          lineNumber: index + 1,
          quantityPerUnit: component.quantityPerUnit,
          quantityIssued: 0,
          valueIssued: 0,
        }),
      ),
    );
  }

  /** The bill the order names, or the product's only active one; it must be the product's own. */
  private async billToRelease(
    manager: EntityManager,
    order: ProductionOrder,
    organizationId: string,
  ): Promise<BillOfMaterial> {
    let bom: BillOfMaterial | null;
    if (order.billOfMaterialId) {
      bom = await manager.findOne(BillOfMaterial, {
        where: { id: order.billOfMaterialId, organizationId },
        relations: { items: true },
      });
      if (!bom) {
        throw new NotFoundError('manufacturing.bill_of_material_not_found', { id: order.billOfMaterialId });
      }
      if (!bom.isActive) {
        throw new BadRequestError('manufacturing.bom_inactive', { name: bom.name, version: bom.version });
      }
    } else {
      const active = await manager.find(BillOfMaterial, {
        where: { organizationId, productId: order.productId, isActive: true },
        relations: { items: true },
      });
      if (active.length === 0) throw new BadRequestError('manufacturing.order_has_no_bom');
      if (active.length > 1) {
        throw new BadRequestError('manufacturing.order_bom_ambiguous', { count: active.length });
      }
      bom = active[0];
    }
    if (bom.productId !== order.productId) {
      throw new BadRequestError('manufacturing.bom_for_another_product');
    }
    return bom;
  }

  // ── Bills of materials ───────────────────────────────────────────────────────

  async findAllBoms(
    organizationId: string,
    query: { page?: number; pageSize?: number } = {},
  ): Promise<Page<BillOfMaterial>> {
    const paging = resolvePaging(query.page, query.pageSize);
    const [rows, total] = await this.bomRepository.findAndCount({
      where: { organizationId },
      order: { createdAt: 'DESC' },
      skip: paging.skip,
      take: paging.take,
    });
    return toPage(rows, total, paging);
  }

  async findOneBom(id: string, organizationId: string): Promise<BillOfMaterial> {
    const bom = await this.bomRepository.findOne({
      where: { id, organizationId },
      relations: { items: true },
      order: { items: { lineNumber: 'ASC' } },
    });
    if (!bom) {
      throw new NotFoundError('manufacturing.bill_of_material_not_found', { id });
    }
    return bom;
  }

  async createBom(dto: CreateBillOfMaterialDto, organizationId: string): Promise<BillOfMaterial> {
    await this.assertBomReferences(dto, organizationId);
    const { items, ...rest } = dto;
    const bom = this.bomRepository.create({
      ...rest,
      organizationId,
      // Items carry the tenant too, so a later direct query on them isolates correctly, and their
      // place in the bill, so it reads back in the order it was typed.
      items: (items ?? []).map((item, index) =>
        this.bomItemRepository.create({ ...item, organizationId, lineNumber: index + 1 }),
      ),
    });
    return this.bomRepository.save(bom);
  }

  async updateBom(
    id: string,
    dto: UpdateBillOfMaterialDto,
    organizationId: string,
  ): Promise<BillOfMaterial> {
    const current = await this.findOneBom(id, organizationId);
    await this.assertBomReferences({ productId: dto.productId ?? current.productId, items: dto.items }, organizationId);
    const { items, ...rest } = dto;
    await this.bomRepository.manager.transaction(async (manager) => {
      const bom = await manager.findOneOrFail(BillOfMaterial, {
        where: { id, organizationId },
        lock: { mode: 'pessimistic_write' },
      });
      await manager.save(BillOfMaterial, manager.merge(BillOfMaterial, bom, rest));
      if (items) {
        // Replace the item set wholesale: a BOM is edited as a document. The old lines go first,
        // so the new ones can take their numbers; orders already released keep their own copy.
        await manager.delete(BillOfMaterialItem, { billOfMaterialId: id, organizationId });
        await manager.save(
          BillOfMaterialItem,
          items.map((item, index) =>
            manager.create(BillOfMaterialItem, { ...item, organizationId, billOfMaterialId: id, lineNumber: index + 1 }),
          ),
        );
      }
    });
    return this.findOneBom(id, organizationId);
  }

  /** A bill of materials production orders were built from stays; it is superseded, not erased. */
  async removeBom(id: string, organizationId: string): Promise<void> {
    await this.findOneBom(id, organizationId);
    await this.bomRepository.manager.transaction(async (manager) => {
      await assertNotInUse(manager, 'bill_of_materials', id, 'manufacturing.bom_in_use');
      await manager.delete(BillOfMaterial, { id, organizationId });
    });
  }

  // ── Work centres ─────────────────────────────────────────────────────────────

  async findAllWorkCenters(
    organizationId: string,
    query: { page?: number; pageSize?: number } = {},
  ): Promise<Page<WorkCenter>> {
    const paging = resolvePaging(query.page, query.pageSize);
    const [rows, total] = await this.workCenterRepository.findAndCount({
      where: { organizationId },
      order: { name: 'ASC' },
      skip: paging.skip,
      take: paging.take,
    });
    return toPage(rows, total, paging);
  }

  async findOneWorkCenter(id: string, organizationId: string): Promise<WorkCenter> {
    const workCenter = await this.workCenterRepository.findOne({
      where: { id, organizationId },
    });
    if (!workCenter) {
      throw new NotFoundError('manufacturing.work_centre_id_not_found', { id });
    }
    return workCenter;
  }

  createWorkCenter(dto: CreateWorkCenterDto, organizationId: string): Promise<WorkCenter> {
    const workCenter = this.workCenterRepository.create({ ...dto, organizationId });
    return this.workCenterRepository.save(workCenter);
  }

  async updateWorkCenter(
    id: string,
    dto: UpdateWorkCenterDto,
    organizationId: string,
  ): Promise<WorkCenter> {
    const workCenter = await this.findOneWorkCenter(id, organizationId);
    return this.workCenterRepository.save(
      this.workCenterRepository.merge(workCenter, dto),
    );
  }

  async removeWorkCenter(id: string, organizationId: string): Promise<void> {
    await this.findOneWorkCenter(id, organizationId);
    await this.workCenterRepository.delete({ id, organizationId });
  }
}
