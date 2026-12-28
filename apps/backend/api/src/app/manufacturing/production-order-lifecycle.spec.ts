import { UnitConversionService } from '../inventory/unit-conversion.service';
import { DataSource } from 'typeorm';
import { ProductKind } from '@virtex/shared/types';
import { ManufacturingService } from './manufacturing.service';
import { ProductionOrder, ProductionStatus } from './entities/production-order.entity';
import { BillOfMaterial } from './entities/bill-of-material.entity';
import { BillOfMaterialItem } from './entities/bill-of-material-item.entity';
import { WorkCenter } from './entities/work-center.entity';
import { Product } from '../inventory/entities/product.entity';
import { StockLedgerService } from '../inventory/stock-ledger.service';
import { PRODUCTION_REPORT_SOURCE, ProductionStockService } from '../inventory/production-stock.service';
import {
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  newId,
  openTestDataSource,
} from '../common/database/testing/integration-db';

/**
 * A production order on a real database: deleted only while it is a plan (record-lifecycle audit,
 * docs/CICLO_DE_VIDA_DE_REGISTROS.md), and moved through its transitions with the stock following
 * (audit 2026-11-07, INV-20 and INV-OP-1: an order «completed» 3 units by PATCH while no component
 * left the warehouse and the finished good never entered it).
 *
 * The entry a report books is `inventory-posting.spec.ts`'s to assert, with the accounting set up;
 * here the posting answers «nothing to book» so the suite stays inside its own module.
 */
describeWithDb('production order lifecycle', () => {
  jest.setTimeout(120_000);

  let dataSource: DataSource;
  let organizationId: string;
  let manufacturing: ManufacturingService;
  const ledger = new StockLedgerService();
  const ACTOR = null;

  beforeAll(async () => {
    dataSource = await openTestDataSource();
    organizationId = await createTestOrganization(dataSource, 'production order lifecycle');
    manufacturing = new ManufacturingService(
      dataSource.getRepository(ProductionOrder),
      dataSource.getRepository(BillOfMaterial),
      dataSource.getRepository(BillOfMaterialItem),
      dataSource.getRepository(WorkCenter),
      new ProductionStockService(ledger, { postProduction: jest.fn().mockResolvedValue(null) } as never, new UnitConversionService(dataSource)),
    );
  });

  afterAll(async () => {
    if (dataSource?.isInitialized && organizationId) {
      // The kardex RESTRICTs its warehouses: cleared first, as the stock-ledger suite does.
      await dataSource.query(`DELETE FROM "stock_movements" WHERE "organization_id" = $1`, [organizationId]);
      await dataSource.query(`DELETE FROM "stock_levels" WHERE "organization_id" = $1`, [organizationId]);
    }
    await dropTestOrganization(dataSource, organizationId);
  });

  const stamp = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const product = async (name: string, cost: number, over: Partial<Product> = {}) =>
    (
      await dataSource.getRepository(Product).save({
        organizationId,
        name: `${name} ${stamp()}`,
        price: 0,
        cost,
        stock: 0,
        kind: ProductKind.GOOD,
        ...over,
      } as unknown as Product)
    ).id;
  const receive = (productId: string, quantity: number, unitCost: number) =>
    dataSource.transaction(async (manager) =>
      ledger.move(manager, organizationId, {
        productId,
        warehouseId: await ledger.resolveWarehouse(manager, organizationId),
        quantity,
        unitCost,
        type: 'PURCHASE_RECEIPT',
        reference: 'QA-RECEPCION',
        sourceType: 'test',
        sourceId: null,
      }),
    );
  const stockOf = async (id: string) => Number((await dataSource.getRepository(Product).findOneByOrFail({ id })).stock);
  const costOf = async (id: string) => Number((await dataSource.getRepository(Product).findOneByOrFail({ id })).cost);

  /** Mesa = 2 tableros + 8 tornillos; 10 tableros at 50 and 50 tornillos at 2 in the warehouse. */
  const workshop = async () => {
    const table = await product('QA Mesa', 0);
    const board = await product('QA Tablero', 50);
    const screw = await product('QA Tornillo', 2);
    await receive(board, 10, 50);
    await receive(screw, 50, 2);
    const bom = await manufacturing.createBom(
      {
        name: `QA LdM Mesa ${stamp()}`,
        productId: table,
        items: [
          { componentProductId: board, quantity: 2 },
          { componentProductId: screw, quantity: 8 },
        ],
      },
      organizationId,
    );
    return { table, board, screw, bom };
  };
  const plan = (productId: string, quantityPlanned: number, billOfMaterialId?: string) =>
    manufacturing.createOrder({ orderNumber: `QA-OP-${stamp()}`, productId, quantityPlanned, billOfMaterialId }, organizationId);

  it('a production order is deleted only while it is a plan', async () => {
    const productId = await newId(dataSource);
    await dataSource.query(`INSERT INTO products (id, organization_id, name) VALUES ($1, $2, 'Mesa')`, [
      productId,
      organizationId,
    ]);
    const [planned, released] = [await newId(dataSource), await newId(dataSource)];
    await dataSource.query(
      `INSERT INTO production_orders (id, organization_id, "orderNumber", "quantityPlanned", product_id, status)
       VALUES ($1, $2, $3, 10, $4, 'PLANNED')`,
      [planned, organizationId, `OP-${planned.slice(0, 8)}`, productId],
    );
    // A released order says when it was released (CHK_production_orders_released).
    await dataSource.query(
      `INSERT INTO production_orders (id, organization_id, "orderNumber", "quantityPlanned", product_id, status, released_at)
       VALUES ($1, $2, $3, 10, $4, 'RELEASED', now())`,
      [released, organizationId, `OP-${released.slice(0, 8)}`, productId],
    );

    await expect(manufacturing.removeOrder(released, organizationId)).rejects.toMatchObject({
      messageKey: 'manufacturing.order_started_cancel_instead',
    });
    await expect(manufacturing.removeOrder(planned, organizationId)).resolves.toBeUndefined();
  });

  it('reports output: the components leave in proportion and the finished good enters at their cost', async () => {
    const { table, board, screw } = await workshop();
    const order = await plan(table, 3);

    const released = await manufacturing.releaseOrder(order.id, organizationId);
    expect(released.status).toBe(ProductionStatus.RELEASED);
    expect(released.releasedAt).toBeInstanceOf(Date);
    expect(released.components?.map((c) => [c.lineNumber, c.componentProductId, c.quantityPerUnit])).toEqual([
      [1, board, 2],
      [2, screw, 8],
    ]);
    // Released, nothing moved yet: stock is issued as output is reported.
    expect(await stockOf(board)).toBe(10);

    const first = await manufacturing.reportOutput(order.id, { quantity: 2 }, organizationId, ACTOR);
    expect(first.status).toBe(ProductionStatus.IN_PROGRESS);
    expect(Number(first.quantityProduced)).toBe(2);
    expect(await stockOf(board)).toBe(6);
    expect(await stockOf(screw)).toBe(34);
    expect(await stockOf(table)).toBe(2);
    // 4 × 50 + 16 × 2 = 232 for 2 tables.
    expect(await costOf(table)).toBe(116);
    const [report] = first.reports ?? [];
    expect([report.sequence, report.quantity, report.materialValue, report.unitCost]).toEqual([1, 2, 232, 116]);
    expect(first.components?.map((c) => [c.quantityIssued, c.valueIssued])).toEqual([
      [4, 200],
      [16, 32],
    ]);

    const kardex: Array<{ type: string; quantity: string; reference: string }> = await dataSource.query(
      `SELECT "type", "quantity", "reference" FROM "stock_movements"
        WHERE "organization_id" = $1 AND "source_type" = $2 AND "source_id" = $3 ORDER BY "type", "quantity"`,
      [organizationId, PRODUCTION_REPORT_SOURCE, report.id],
    );
    expect(kardex.map((row) => [row.type, Number(row.quantity), row.reference])).toEqual([
      ['PRODUCTION_ISSUE', -16, `${order.orderNumber}/1`],
      ['PRODUCTION_ISSUE', -4, `${order.orderNumber}/1`],
      ['PRODUCTION_RECEIPT', 2, `${order.orderNumber}/1`],
    ]);

    // Partial output, then the rest: numbered within the order.
    const second = await manufacturing.reportOutput(order.id, { quantity: 1 }, organizationId, ACTOR);
    expect(second.reports?.map((r) => r.sequence)).toEqual([1, 2]);
    expect(Number(second.quantityProduced)).toBe(3);
    expect(await stockOf(table)).toBe(3);
    expect(await stockOf(board)).toBe(4);

    const completed = await manufacturing.completeOrder(order.id, organizationId);
    expect(completed.status).toBe(ProductionStatus.COMPLETED);
    expect(completed.completedAt).toBeInstanceOf(Date);
    await expect(manufacturing.reportOutput(order.id, { quantity: 1 }, organizationId, ACTOR)).rejects.toMatchObject({
      messageKey: 'manufacturing.order_not_on_the_floor',
    });
    await expect(manufacturing.cancelOrder(order.id, { reason: 'Prueba' }, organizationId)).rejects.toMatchObject({
      messageKey: 'manufacturing.order_with_output_complete_instead',
    });
  });

  it('is made and counted by weight, to the gram and finer', async () => {
    const cheese = await product('QA Queso', 0);
    const milk = await product('QA Leche', 60);
    await receive(milk, 20, 60);
    // Four decimals was the most a bill of materials took, and two an order: 0.375 kg was refused.
    const bom = await manufacturing.createBom(
      { name: `QA LdM Queso ${stamp()}`, productId: cheese, items: [{ componentProductId: milk, quantity: 8.333333 }] },
      organizationId,
    );
    expect(Number(bom.items[0].quantity)).toBe(8.333333);
    const order = await plan(cheese, 1.125);
    expect(Number(order.quantityPlanned)).toBe(1.125);
    await manufacturing.releaseOrder(order.id, organizationId);

    await manufacturing.reportOutput(order.id, { quantity: 0.375 }, organizationId, ACTOR);
    const all = await manufacturing.reportOutput(order.id, { quantity: 0.75 }, organizationId, ACTOR);

    expect(Number(all.quantityProduced)).toBe(1.125);
    expect(await stockOf(cheese)).toBe(1.125);
    // 0.375 × 8.333333 = 3.125 and 0.75 × 8.333333 = 6.25, each to the six decimals of the warehouse.
    expect(await stockOf(milk)).toBe(10.625);
  });

  it('an order released before production reports existed takes its copy of the bill at its first output', async () => {
    const { table, board, screw, bom } = await workshop();
    const order = await plan(table, 2);
    // What ProductionReporting1790150000000 leaves of an order released before it: the status and
    // its date, and no copy of the bill.
    await dataSource.query(`UPDATE production_orders SET status = 'RELEASED', released_at = now() WHERE id = $1`, [
      order.id,
    ]);

    const reported = await manufacturing.reportOutput(order.id, { quantity: 1 }, organizationId, ACTOR);
    expect(reported.status).toBe(ProductionStatus.IN_PROGRESS);
    expect(reported.billOfMaterialId).toBe(bom.id);
    expect(reported.components?.map((c) => [c.lineNumber, c.componentProductId, c.quantityPerUnit, c.quantityIssued, c.valueIssued])).toEqual([
      [1, board, 2, 2, 100],
      [2, screw, 8, 8, 16],
    ]);
    expect([await stockOf(board), await stockOf(screw), await stockOf(table)]).toEqual([8, 42, 1]);
    expect(await costOf(table)).toBe(116);

    // One with no bill to take it from is refused with the reason, and nothing moves.
    const chair = await product('QA Silla', 0);
    const orphan = await plan(chair, 1);
    await dataSource.query(`UPDATE production_orders SET status = 'RELEASED', released_at = now() WHERE id = $1`, [
      orphan.id,
    ]);
    await expect(manufacturing.reportOutput(orphan.id, { quantity: 1 }, organizationId, ACTOR)).rejects.toMatchObject({
      messageKey: 'manufacturing.order_has_no_bom',
    });
    expect(await stockOf(chair)).toBe(0);
  });

  it('refuses output the warehouse cannot cover and moves nothing; the order is then cancelled', async () => {
    const { table, board, screw } = await workshop();
    const order = await plan(table, 10);
    await manufacturing.releaseOrder(order.id, organizationId);

    // 10 tables need 20 tableros; 10 are held.
    await expect(manufacturing.reportOutput(order.id, { quantity: 10 }, organizationId, ACTOR)).rejects.toMatchObject({
      messageKey: 'inventory.not_enough_stock_in_warehouse',
    });
    expect([await stockOf(board), await stockOf(screw), await stockOf(table)]).toEqual([10, 50, 0]);
    const after = await manufacturing.findOneOrder(order.id, organizationId);
    expect(after.status).toBe(ProductionStatus.RELEASED);
    expect(Number(after.quantityProduced)).toBe(0);
    expect(after.reports).toEqual([]);

    await expect(manufacturing.completeOrder(order.id, organizationId)).rejects.toMatchObject({
      messageKey: 'manufacturing.order_without_output_cancel_instead',
    });
    const cancelled = await manufacturing.cancelOrder(order.id, { reason: 'Falta material' }, organizationId);
    expect(cancelled.status).toBe(ProductionStatus.CANCELLED);
    expect(cancelled.cancelledAt).toBeInstanceOf(Date);
    expect(cancelled.cancellationReason).toBe('Falta material');
  });

  it('works from the bill as released, not as edited afterwards, and fixes the plan', async () => {
    const { table, board, screw, bom } = await workshop();
    const order = await plan(table, 1, bom.id);
    await manufacturing.releaseOrder(order.id, organizationId);

    // The bill changes for the next order: 5 tableros, no tornillos.
    await manufacturing.updateBom(bom.id, { items: [{ componentProductId: board, quantity: 5 }] }, organizationId);
    await expect(manufacturing.updateOrder(order.id, { quantityPlanned: 4 }, organizationId)).rejects.toMatchObject({
      messageKey: 'manufacturing.order_plan_fixed_once_released',
    });

    await manufacturing.reportOutput(order.id, { quantity: 1 }, organizationId, ACTOR);
    expect(await stockOf(board)).toBe(8);
    expect(await stockOf(screw)).toBe(42);
  });

  it('keeps the lines of a bill in the order they were typed, when created and when replaced', async () => {
    const table = await product('QA Mesa', 0);
    const parts = [await product('QA Pata', 5), await product('QA Tablero', 50), await product('QA Barniz', 9)];
    const bom = await manufacturing.createBom(
      {
        name: `QA LdM orden ${stamp()}`,
        productId: table,
        items: parts.map((componentProductId, index) => ({ componentProductId, quantity: index + 1 })),
      },
      organizationId,
    );
    const read = async () =>
      (await manufacturing.findOneBom(bom.id, organizationId)).items.map((item) => [item.lineNumber, item.componentProductId]);
    expect(await read()).toEqual(parts.map((id, index) => [index + 1, id]));

    const reversed = [...parts].reverse();
    await manufacturing.updateBom(
      bom.id,
      { items: reversed.map((componentProductId) => ({ componentProductId, quantity: 1 })) },
      organizationId,
    );
    expect(await read()).toEqual(reversed.map((id, index) => [index + 1, id]));
  });

  it('refuses at release a bill stated in another unit than the component is stocked in', async () => {
    const { table, board } = await workshop();
    const [kilogram] = await dataSource.query<{ id: string }[]>(`SELECT id FROM unit_of_measure WHERE symbol = 'KG'`);
    const bom = await manufacturing.createBom(
      {
        name: `QA LdM en kilos ${stamp()}`,
        productId: table,
        items: [{ componentProductId: board, quantity: 2, unitOfMeasureId: kilogram.id }],
      },
      organizationId,
    );
    const order = await plan(table, 1, bom.id);

    await expect(manufacturing.releaseOrder(order.id, organizationId)).rejects.toMatchObject({
      messageKey: 'inventory.production_unit_differs_from_stock_unit',
    });
    const after = await manufacturing.findOneOrder(order.id, organizationId);
    expect(after.status).toBe(ProductionStatus.PLANNED);
    expect(after.components).toEqual([]);
  });

  it('keeps the database from naming a product that does not exist or is another company’s (INV-21)', async () => {
    const { table, bom } = await workshop();
    const other = await createTestOrganization(dataSource, 'production order lifecycle, another company');
    try {
      const foreign = await newId(dataSource);
      await dataSource.query(`INSERT INTO products (id, organization_id, name) VALUES ($1, $2, 'Mesa ajena')`, [
        foreign,
        other,
      ]);
      const missing = await newId(dataSource);
      const order = (productId: string) =>
        dataSource.query(
          `INSERT INTO production_orders (organization_id, "orderNumber", "quantityPlanned", product_id) VALUES ($1, $2, 1, $3)`,
          [organizationId, `QA-OP-${stamp()}`, productId],
        );
      const bill = (productId: string) =>
        dataSource.query(`INSERT INTO bill_of_materials (organization_id, name, product_id) VALUES ($1, 'QA', $2)`, [
          organizationId,
          productId,
        ]);
      const line = (productId: string) =>
        dataSource.query(
          `INSERT INTO bill_of_material_items (organization_id, bill_of_material_id, line_number, component_product_id, quantity)
           VALUES ($1, $2, 99, $3, 1)`,
          [organizationId, bom.id, productId],
        );

      await expect(order(missing)).rejects.toThrow(/FK_production_orders_product/);
      await expect(bill(missing)).rejects.toThrow(/FK_bill_of_materials_product/);
      await expect(line(missing)).rejects.toThrow(/FK_bill_of_material_items_component/);
      for (const attempt of [order, bill, line]) {
        await expect(attempt(foreign)).rejects.toThrow(/not available to its tenant/);
      }
      // The company's own product is accepted.
      await expect(order(table)).resolves.toBeDefined();
    } finally {
      // Deleted here, not with `dropTestOrganization`, which also closes the data source.
      await dataSource.query(`DELETE FROM organizations WHERE id = $1`, [other]);
    }
  });

  it('keeps the database from closing an order without its date', async () => {
    const { table } = await workshop();
    const order = await plan(table, 1);

    // What the old PATCH did, attempted on the row itself.
    await expect(
      dataSource.query(`UPDATE production_orders SET status = 'COMPLETED', "quantityProduced" = 3 WHERE id = $1`, [order.id]),
    ).rejects.toThrow(/CHK_production_orders_(released|completed)/);
  });
});
