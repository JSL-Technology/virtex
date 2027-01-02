import { Injectable } from '@nestjs/common';
import { Repository } from 'typeorm';
import { ProductionOrder, ProductionStatus } from './entities/production-order.entity';
import { BillOfMaterial } from './entities/bill-of-material.entity';
import { BillOfMaterialItem } from './entities/bill-of-material-item.entity';
import { WorkCenter } from './entities/work-center.entity';
import { CreateProductionOrderDto } from './dto/create-production-order.dto';
import { UpdateProductionOrderDto } from './dto/update-production-order.dto';
import { CreateWorkCenterDto } from './dto/create-work-center.dto';
import { UpdateWorkCenterDto } from './dto/update-work-center.dto';
import { CreateBillOfMaterialDto } from './dto/create-bill-of-material.dto';
import { UpdateBillOfMaterialDto } from './dto/update-bill-of-material.dto';
import { ConflictError, NotFoundError } from '../i18n/localized.exception';
import { assertNotInUse } from '../common/database/dependents';
import { Page, resolvePaging, toPage } from '../common/pagination';
import { assertTenantOwns } from '../shared/tenancy/tenant-ownership';
import { BadRequestError } from '../i18n/localized.exception';
import { InjectTenantRepository } from '../shared/tenancy/tenant-unit-of-work';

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
 */
@Injectable()
export class ManufacturingService {
  constructor(
    @InjectTenantRepository(ProductionOrder)
    private readonly productionOrderRepository: Repository<ProductionOrder>,
    @InjectTenantRepository(BillOfMaterial)
    private readonly bomRepository: Repository<BillOfMaterial>,
    @InjectTenantRepository(BillOfMaterialItem)
    private readonly bomItemRepository: Repository<BillOfMaterialItem>,
    @InjectTenantRepository(WorkCenter)
    private readonly workCenterRepository: Repository<WorkCenter>,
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

  async findOneOrder(id: string, organizationId: string): Promise<ProductionOrder> {
    const order = await this.productionOrderRepository.findOne({
      where: { id, organizationId },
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
    await this.assertOrderReferences(dto, organizationId);
    const order = this.productionOrderRepository.create({ ...dto, organizationId });
    return this.productionOrderRepository.save(order);
  }

  /**
   * Every id an order or a bill of materials names must be this organization's (audit 2026-10-31,
   * MFG-02: a BOM component and an order product of another tenant were accepted).
   */
  private async assertOrderReferences(
    dto: { productId?: string; billOfMaterialId?: string },
    organizationId: string,
  ): Promise<void> {
    const manager = this.productionOrderRepository.manager;
    await assertTenantOwns(manager, 'products', dto.productId, organizationId, { field: 'productId' });
    await assertTenantOwns(manager, BillOfMaterial, dto.billOfMaterialId, organizationId, { field: 'billOfMaterialId' });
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

  async updateOrder(
    id: string,
    dto: UpdateProductionOrderDto,
    organizationId: string,
  ): Promise<ProductionOrder> {
    const order = await this.findOneOrder(id, organizationId);
    await this.assertOrderReferences(dto, organizationId);
    return this.productionOrderRepository.save(
      this.productionOrderRepository.merge(order, dto),
    );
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
    const order = await this.findOneOrder(id, organizationId);
    const deletable =
      (order.status === ProductionStatus.PLANNED || order.status === ProductionStatus.CANCELLED) &&
      Number(order.quantityProduced ?? 0) === 0;
    if (!deletable) {
      throw new ConflictError('manufacturing.order_started_cancel_instead', { status: order.status });
    }
    await this.productionOrderRepository.delete({ id, organizationId });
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
      relations: ['items'],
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
      // Items carry the tenant too, so a later direct query on them isolates correctly.
      items: (items ?? []).map((item) =>
        this.bomItemRepository.create({ ...item, organizationId }),
      ),
    });
    return this.bomRepository.save(bom);
  }

  async updateBom(
    id: string,
    dto: UpdateBillOfMaterialDto,
    organizationId: string,
  ): Promise<BillOfMaterial> {
    const bom = await this.findOneBom(id, organizationId);
    await this.assertBomReferences({ productId: dto.productId ?? bom.productId, items: dto.items }, organizationId);
    const { items, ...rest } = dto;
    this.bomRepository.merge(bom, rest);
    if (items) {
      // Replace the item set wholesale: a BOM is edited as a document, and `cascade` on the
      // relation removes the orphans left behind.
      bom.items = items.map((item) =>
        this.bomItemRepository.create({ ...item, organizationId }),
      );
    }
    return this.bomRepository.save(bom);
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
