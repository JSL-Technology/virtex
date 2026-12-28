import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ManufacturingService } from './manufacturing.service';
import { ProductionOrder, ProductionStatus } from './entities/production-order.entity';
import { CreateProductionOrderDto } from './dto/create-production-order.dto';
import { UpdateProductionOrderDto } from './dto/update-production-order.dto';
import { ReportProductionDto } from './dto/report-production.dto';
import { NotFoundError } from '../i18n/localized.exception';

/**
 * Tenant isolation and the order's transitions, pinned as regressions.
 *
 * `findAllOrders` used to be `this.productionOrderRepository.find()` with no argument — it returned
 * every tenant's production orders to any authenticated caller. These tests assert the opposite:
 * that every read is scoped to the organization it was asked for, and that the tenant is stamped on
 * a create rather than taken from the caller.
 *
 * And an order could be PATCHed to `COMPLETED` with a quantity produced while nothing moved
 * (audit 2026-11-07, INV-20): the status and the quantity produced are refused by name, and each
 * transition checks the state it starts from. They mock the repositories, so they need no database
 * and run in every environment; `production-order-lifecycle.spec.ts` runs the same flow on one.
 */
describe('ManufacturingService — tenant isolation', () => {
  const ORG = '11111111-1111-1111-1111-111111111111';
  const OTHER_ORG = '22222222-2222-2222-2222-222222222222';

  function build(ownedCount = 1, locked: Partial<ProductionOrder> | null = null) {
    // References are checked through the repository's manager (assertTenantOwns): `ownedCount` is
    // how many of the referenced ids the tenant owns.
    const ownership = { count: jest.fn().mockResolvedValue(ownedCount) };
    // The transaction's manager: what `lockOrder` reads, and where a transition writes.
    const tx = {
      getRepository: jest.fn().mockReturnValue(ownership),
      query: jest.fn().mockResolvedValue([{ n: ownedCount }]),
      findOne: jest.fn().mockResolvedValue(locked),
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn((value) => Promise.resolve(value)),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const manager = {
      getRepository: jest.fn().mockReturnValue(ownership),
      query: jest.fn().mockResolvedValue([{ n: ownedCount }]),
      findOne: jest.fn().mockResolvedValue(null),
      transaction: jest.fn((work: (m: typeof tx) => Promise<unknown>) => work(tx)),
    };
    const productionOrderRepository = {
      manager,
      findAndCount: jest.fn().mockResolvedValue([[], 0]),
      findOne: jest.fn().mockResolvedValue(locked),
      create: jest.fn((value) => value),
      save: jest.fn((value) => Promise.resolve({ id: 'new', ...value })),
    };
    const bomRepository = { findAndCount: jest.fn().mockResolvedValue([[], 0]), manager } as any;
    const bomItemRepository = { create: jest.fn((v) => v) } as any;
    const workCenterRepository = { findAndCount: jest.fn().mockResolvedValue([[], 0]) } as any;
    const productionStock = { componentsInStockUnits: jest.fn(), recordProduction: jest.fn() };

    const service = new ManufacturingService(
      productionOrderRepository as any,
      bomRepository,
      bomItemRepository,
      workCenterRepository,
      productionStock as any,
    );
    return { service, productionOrderRepository, tx, productionStock };
  }

  it('scopes the order list to the caller organization', async () => {
    const { service, productionOrderRepository } = build();

    await service.findAllOrders(ORG, {});

    expect(productionOrderRepository.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({ where: { organizationId: ORG } }),
    );
  });

  it('stamps the tenant on create and does not trust a body-supplied one', async () => {
    const { service, productionOrderRepository } = build();

    await service.createOrder(
      // A malicious body attempting to plant another tenant's id is overwritten by the argument.
      { organizationId: OTHER_ORG, orderNumber: 'PO-1', productId: 'p', quantityPlanned: 1 } as any,
      ORG,
    );

    const created = productionOrderRepository.create.mock.calls[0][0];
    expect(created.organizationId).toBe(ORG);
  });

  it('creates an order as a plan, whatever status or output the body carried', async () => {
    const { service, productionOrderRepository } = build();

    await service.createOrder(
      { orderNumber: 'PO-3', productId: 'p', quantityPlanned: 3, status: null, quantityProduced: null } as any,
      ORG,
    );

    const created = productionOrderRepository.create.mock.calls[0][0];
    expect(created).not.toHaveProperty('status');
    expect(created).not.toHaveProperty('quantityProduced');
  });

  it('refuses an order whose product belongs to another tenant (MFG-02)', async () => {
    const { service, productionOrderRepository } = build(0);

    await expect(
      service.createOrder({ orderNumber: 'PO-2', productId: 'foreign', quantityPlanned: 1 } as any, ORG),
    ).rejects.toMatchObject({ status: 404 });
    expect(productionOrderRepository.save).not.toHaveBeenCalled();
  });

  it('scopes a single-order lookup and 404s across tenants', async () => {
    const { service, productionOrderRepository } = build();
    productionOrderRepository.findOne.mockResolvedValue(null);

    await expect(service.findOneOrder('some-id', ORG)).rejects.toBeInstanceOf(NotFoundError);
    expect(productionOrderRepository.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'some-id', organizationId: ORG } }),
    );
  });

  it('scopes deletes by tenant, never by id alone', async () => {
    // Still a plan: only a planned order is deletable at all (record-lifecycle audit).
    const { service, tx } = build(1, { id: 'x', organizationId: ORG, status: ProductionStatus.PLANNED, quantityProduced: 0 });

    await service.removeOrder('x', ORG);

    expect(tx.findOne).toHaveBeenCalledWith(
      ProductionOrder,
      expect.objectContaining({ where: { id: 'x', organizationId: ORG }, lock: { mode: 'pessimistic_write' } }),
    );
    expect(tx.delete).toHaveBeenCalledWith(ProductionOrder, { id: 'x', organizationId: ORG });
  });
});

describe('ManufacturingService — an order moves through its transitions (INV-20)', () => {
  const ORG = '11111111-1111-1111-1111-111111111111';

  function build(locked: Partial<ProductionOrder>) {
    const tx = {
      findOne: jest.fn().mockResolvedValue({ id: 'o', organizationId: ORG, quantityProduced: 0, ...locked }),
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn((value) => Promise.resolve(value)),
      getRepository: jest.fn().mockReturnValue({ count: jest.fn().mockResolvedValue(1) }),
      query: jest.fn().mockResolvedValue([{ n: 1 }]),
    };
    const manager = { transaction: jest.fn((work: (m: typeof tx) => Promise<unknown>) => work(tx)) };
    const productionStock = { componentsInStockUnits: jest.fn(), recordProduction: jest.fn() };
    const service = new ManufacturingService(
      { manager, findOne: jest.fn().mockResolvedValue({ id: 'o' }) } as any,
      {} as any,
      {} as any,
      {} as any,
      productionStock as any,
    );
    return { service, tx, productionStock };
  }

  it('fixes the plan of a released order, and still lets its dates move', async () => {
    const { service, tx } = build({ status: ProductionStatus.RELEASED });

    await expect(service.updateOrder('o', { quantityPlanned: 5 }, ORG)).rejects.toMatchObject({
      messageKey: 'manufacturing.order_plan_fixed_once_released',
    });
    expect(tx.save).not.toHaveBeenCalled();

    await service.updateOrder('o', { endDate: '2026-12-31' }, ORG);
    expect(tx.save).toHaveBeenCalledWith(expect.objectContaining({ endDate: new Date('2026-12-31') }));
  });

  it('does not touch a closed order', async () => {
    const { service, tx } = build({ status: ProductionStatus.COMPLETED });

    await expect(service.updateOrder('o', { endDate: '2026-12-31' }, ORG)).rejects.toMatchObject({
      messageKey: 'manufacturing.order_closed',
    });
    expect(tx.save).not.toHaveBeenCalled();
  });

  it('reports output only against an order on the floor', async () => {
    const { service, productionStock } = build({ status: ProductionStatus.PLANNED });

    await expect(service.reportOutput('o', { quantity: 1 }, ORG, null)).rejects.toMatchObject({
      messageKey: 'manufacturing.order_not_on_the_floor',
    });
    expect(productionStock.recordProduction).not.toHaveBeenCalled();
  });

  it('releases only a planned order', async () => {
    const { service, productionStock } = build({ status: ProductionStatus.IN_PROGRESS });

    await expect(service.releaseOrder('o', ORG)).rejects.toMatchObject({
      messageKey: 'manufacturing.order_not_planned',
    });
    expect(productionStock.componentsInStockUnits).not.toHaveBeenCalled();
  });

  it('completes an order that produced, never one that produced nothing', async () => {
    const empty = build({ status: ProductionStatus.RELEASED });
    await expect(empty.service.completeOrder('o', ORG)).rejects.toMatchObject({
      messageKey: 'manufacturing.order_without_output_cancel_instead',
    });

    const produced = build({ status: ProductionStatus.IN_PROGRESS, quantityProduced: 2 });
    await produced.service.completeOrder('o', ORG);
    expect(produced.tx.save).toHaveBeenCalledWith(
      expect.objectContaining({ status: ProductionStatus.COMPLETED, completedAt: expect.any(Date) }),
    );
  });

  it('cancels an order that produced nothing, and keeps why; one that produced is completed instead', async () => {
    const produced = build({ status: ProductionStatus.IN_PROGRESS, quantityProduced: 2 });
    await expect(produced.service.cancelOrder('o', { reason: 'Sin material' }, ORG)).rejects.toMatchObject({
      messageKey: 'manufacturing.order_with_output_complete_instead',
    });
    expect(produced.tx.save).not.toHaveBeenCalled();

    const released = build({ status: ProductionStatus.RELEASED });
    await released.service.cancelOrder('o', { reason: 'Sin material' }, ORG);
    expect(released.tx.save).toHaveBeenCalledWith(
      expect.objectContaining({
        status: ProductionStatus.CANCELLED,
        cancelledAt: expect.any(Date),
        cancellationReason: 'Sin material',
      }),
    );
  });
});

describe('production order DTOs — the status and the output are not fields (INV-20)', () => {
  /** As the global ValidationPipe runs it. */
  const errors = async (type: new () => object, body: object) =>
    (await validate(plainToInstance(type, body), { whitelist: true, forbidNonWhitelisted: true })).flatMap((error) =>
      Object.values(error.constraints ?? {}),
    );

  it('refuses a PATCH that sets the status or the quantity produced, by name', async () => {
    // The audit's reproduction (INV-OP-1): PATCH {status: COMPLETED, quantityProduced: 3}.
    expect(await errors(UpdateProductionOrderDto, { status: 'COMPLETED', quantityProduced: 3 })).toEqual(
      expect.arrayContaining([
        'manufacturing.order_status_through_transitions',
        'manufacturing.order_output_through_reports',
      ]),
    );
  });

  it('refuses them on create too, and accepts the plan', async () => {
    expect(
      await errors(CreateProductionOrderDto, { orderNumber: 'OP-1', productId: 'b7f3a4a2-1b2c-4d5e-8f90-123456789abc', quantityPlanned: 3, status: 'IN_PROGRESS' }),
    ).toEqual(['manufacturing.order_status_through_transitions']);
    expect(
      await errors(CreateProductionOrderDto, { orderNumber: 'OP-1', productId: 'b7f3a4a2-1b2c-4d5e-8f90-123456789abc', quantityPlanned: 3 }),
    ).toEqual([]);
    expect(await errors(UpdateProductionOrderDto, { endDate: '2026-12-31' })).toEqual([]);
  });

  it('takes the quantities the warehouse keeps: six decimals, and no line without any', async () => {
    expect(await errors(UpdateProductionOrderDto, { quantityPlanned: 0.375 })).toEqual([]);
    expect(await errors(ReportProductionDto, { quantity: 0.375 })).toEqual([]);
    expect(await errors(ReportProductionDto, { quantity: 0 })).toEqual(['validation.constraints.is_positive']);
  });
});
