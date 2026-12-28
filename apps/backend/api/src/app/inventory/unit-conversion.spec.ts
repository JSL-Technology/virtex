import { DataSource } from 'typeorm';
import { ProductKind } from '@virtex/shared/types';
import { Product } from './entities/product.entity';
import { ProductUnitConversion } from './entities/product-unit-conversion.entity';
import { Warehouse } from '../supply-chain/entities/warehouse.entity';
import { StockLedgerService } from './stock-ledger.service';
import { InventoryService } from './inventory.service';
import { CatalogueUnit, UnitConversionService, factorBetween, normaliseUnit } from './unit-conversion.service';
import { perLineUnit, perStockUnit, toStockQuantity } from './contracts/unit-conversion.contract';

/**
 * Units of measure that convert (audit 2026-11-07, INV-14).
 *
 * The rule first, on its own — same unit, a product's packaging, two units of a category, and a
 * unit of the category of a packaging —, then the resolver and the stock movements against
 * PostgreSQL: ten boxes of 24 received at 480 are 240 pieces at 20 on the kardex, and two boxes
 * sold leave as 48 pieces and cost 960.
 */
const catalogue: Map<string, CatalogueUnit> = new Map(
  [
    { symbol: 'UND', category: 'Units', ratio: 1 },
    { symbol: 'DOC', category: 'Units', ratio: 12 },
    { symbol: 'CJ', category: 'Units', ratio: null },
    { symbol: 'KG', category: 'Weight', ratio: 1 },
    { symbol: 'G', category: 'Weight', ratio: 0.001 },
    { symbol: 'LB', category: 'Weight', ratio: 0.45359237 },
    { symbol: 'L', category: 'Volume', ratio: 1 },
  ].map((unit) => [unit.symbol, unit]),
);

describe('factorBetween (INV-14)', () => {
  const none = new Map<string, number>();

  it('is 1 between a unit and itself', () => {
    expect(factorBetween('UND', 'UND', catalogue, none)).toBe(1);
  });

  it('converts within a category by the ratios to its reference unit', () => {
    expect(factorBetween('G', 'KG', catalogue, none)).toBe(0.001);
    expect(factorBetween('KG', 'G', catalogue, none)).toBe(1000);
    expect(factorBetween('LB', 'KG', catalogue, none)).toBe(0.45359237);
    expect(factorBetween('DOC', 'UND', catalogue, none)).toBe(12);
  });

  it('takes a box from the product: the catalogue does not know what it holds', () => {
    expect(factorBetween('CJ', 'UND', catalogue, none)).toBeNull();
    expect(factorBetween('CJ', 'UND', catalogue, new Map([['CJ', 24]]))).toBe(24);
  });

  it('prefers the product packaging to the catalogue ratio', () => {
    expect(factorBetween('DOC', 'UND', catalogue, new Map([['DOC', 10]]))).toBe(10);
  });

  it('crosses categories through a packaging, and through it reaches the whole category', () => {
    // A piece stocked by the unit, sold by the kilogram at 2 pieces a kilogram — and so by the pound.
    const rows = new Map([['KG', 2]]);
    expect(factorBetween('KG', 'UND', catalogue, rows)).toBe(2);
    expect(factorBetween('LB', 'UND', catalogue, rows)).toBe(0.90718474);
    expect(factorBetween('G', 'UND', catalogue, rows)).toBe(0.002);
  });

  it('refuses what does not convert', () => {
    expect(factorBetween('L', 'KG', catalogue, none)).toBeNull();
    expect(factorBetween('XX', 'UND', catalogue, none)).toBeNull();
  });

  it('normalises symbols', () => {
    expect(normaliseUnit('  cj ')).toBe('CJ');
    expect(normaliseUnit('   ')).toBeNull();
    expect(normaliseUnit(null)).toBeNull();
  });

  it('converts quantities and per-unit amounts at the scale they are kept', () => {
    expect(toStockQuantity(10, 24)).toBe(240);
    expect(toStockQuantity(500, 0.001)).toBe(0.5);
    expect(toStockQuantity(3, undefined)).toBe(3);
    expect(toStockQuantity(1, 1 / 3)).toBe(0.333333);
    expect(perStockUnit(480, 24)).toBe(20);
    expect(perLineUnit(20, 24)).toBe(480);
    expect(perStockUnit(100, 3)).toBe(33.333333);
    expect(perLineUnit(7.5, null)).toBe(7.5);
  });
});

const DB_AVAILABLE = Boolean(process.env['DB_HOST'] && process.env['DB_NAME']);
const describeWithDb = DB_AVAILABLE ? describe : describe.skip;

describeWithDb('Unit conversions against PostgreSQL (INV-14)', () => {
  jest.setTimeout(60_000);
  let ds: DataSource;
  let units: UnitConversionService;
  let inventory: InventoryService;
  let organizationId: string;
  let warehouseId: string;
  let chairId: string;
  let flourId: string;
  let serviceId: string;

  beforeAll(async () => {
    ds = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'],
      port: Number(process.env['DB_PORT'] ?? 5432),
      username: process.env['DB_USERNAME'],
      password: process.env['DB_PASSWORD'] || undefined,
      database: process.env['DB_NAME'],
      synchronize: false,
      logging: false,
      entities: [`${__dirname}/../**/*.entity.{js,ts}`],
    });
    await ds.initialize();
    units = new UnitConversionService(ds);
    inventory = new InventoryService(
      ds.getRepository(Product),
      ds,
      {} as never,
      {} as never,
      new StockLedgerService(),
      {} as never,
      units,
    );
  });

  afterAll(async () => {
    await ds?.destroy();
  });

  beforeEach(async () => {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    organizationId = (await ds.getRepository('Organization').save({ legalName: `Unidades ${stamp}` })).id;
    warehouseId = (
      await ds.getRepository(Warehouse).save({ organizationId, name: 'Central', isActive: true, isDefault: true } as Warehouse)
    ).id;
    const products = ds.getRepository(Product);
    chairId = (
      await products.save({
        organizationId,
        name: `Silla ${stamp}`,
        price: 50,
        cost: 0,
        stock: 0,
        kind: ProductKind.GOOD,
        unitOfMeasure: 'UND',
        salesUnitOfMeasure: 'CJ',
        purchaseUnitOfMeasure: 'CJ',
      } as unknown as Product)
    ).id;
    flourId = (
      await products.save({ organizationId, name: `Harina ${stamp}`, price: 80, cost: 0, stock: 0, kind: ProductKind.GOOD, unitOfMeasure: 'KG' } as unknown as Product)
    ).id;
    serviceId = (
      await products.save({ organizationId, name: `Armado ${stamp}`, price: 100, cost: 0, stock: 0, kind: ProductKind.SERVICE, unitOfMeasure: 'SRV' } as unknown as Product)
    ).id;
    await ds.getRepository(ProductUnitConversion).save({ organizationId, productId: chairId, unitOfMeasure: 'CJ', factor: 24 });
  });

  afterEach(async () => {
    await ds.query(`DELETE FROM "stock_movements" WHERE "organization_id" = $1`, [organizationId]);
    await ds.query(`DELETE FROM "stock_levels" WHERE "organization_id" = $1`, [organizationId]);
    await ds.getRepository('Organization').delete({ id: organizationId });
  });

  it('resolves each line: its unit, else the product default for the purpose, else the stock unit', async () => {
    const resolved = await units.resolve(organizationId, [
      { productId: chairId, unitOfMeasure: 'cj' },
      { productId: chairId, purpose: 'sales' },
      { productId: chairId },
      { productId: flourId, unitOfMeasure: 'G' },
      { productId: flourId, unitOfMeasure: 'LB' },
      { productId: serviceId, unitOfMeasure: 'HR' },
      { productId: null, unitOfMeasure: 'm2' },
    ]);
    expect(resolved).toEqual([
      { unitOfMeasure: 'CJ', stockUnit: 'UND', factor: 24 },
      { unitOfMeasure: 'CJ', stockUnit: 'UND', factor: 24 },
      { unitOfMeasure: 'UND', stockUnit: 'UND', factor: 1 },
      { unitOfMeasure: 'G', stockUnit: 'KG', factor: 0.001 },
      { unitOfMeasure: 'LB', stockUnit: 'KG', factor: 0.45359237 },
      // A service holds no stock: what it prints is not converted.
      { unitOfMeasure: 'HR', stockUnit: 'SRV', factor: 1 },
      { unitOfMeasure: 'M2', stockUnit: 'M2', factor: 1 },
    ]);
  });

  it('offers each line the units that convert, the stock unit first, with the product defaults', async () => {
    const chair = await units.optionsFor(organizationId, chairId);
    expect(chair.stockUnit).toBe('UND');
    expect(chair.salesUnit).toBe('CJ');
    expect(chair.purchaseUnit).toBe('CJ');
    expect(chair.units[0]).toEqual({ unitOfMeasure: 'UND', factor: 1 });
    expect(chair.units).toEqual(expect.arrayContaining([{ unitOfMeasure: 'CJ', factor: 24 }, { unitOfMeasure: 'DOC', factor: 12 }]));
    // Nothing of another category: a chair is not sold by the litre.
    expect(chair.units.some((unit) => unit.unitOfMeasure === 'KG' || unit.unitOfMeasure === 'L')).toBe(false);

    const flour = await units.optionsFor(organizationId, flourId);
    expect(flour.units).toEqual(expect.arrayContaining([{ unitOfMeasure: 'G', factor: 0.001 }, { unitOfMeasure: 'LB', factor: 0.45359237 }]));
    const service = await units.optionsFor(organizationId, serviceId);
    expect(service.units).toEqual([{ unitOfMeasure: 'SRV', factor: 1 }]);
  });

  it('refuses a unit nobody defined, and one that does not convert', async () => {
    await expect(units.resolve(organizationId, [{ productId: flourId, unitOfMeasure: 'XYZ' }])).rejects.toMatchObject({
      messageKey: 'uom.errors.unknown_unit',
    });
    await expect(units.resolve(organizationId, [{ productId: flourId, unitOfMeasure: 'L' }])).rejects.toMatchObject({
      messageKey: 'uom.errors.no_conversion',
    });
    // A box of flour holds whatever this product says; it says nothing.
    await expect(units.resolve(organizationId, [{ productId: flourId, unitOfMeasure: 'CJ' }])).rejects.toMatchObject({
      messageKey: 'uom.errors.no_conversion',
    });
  });

  it('takes a company unit with a ratio into its category: a 50 kg sack is 50 KG', async () => {
    await ds.getRepository('TenantUnitOfMeasure').save({ organizationId, symbol: 'SC50', name: 'Saco 50 kg', category: 'Weight', ratio: 50 });
    const [sack] = await units.resolve(organizationId, [{ productId: flourId, unitOfMeasure: 'SC50' }]);
    expect(sack).toEqual({ unitOfMeasure: 'SC50', stockUnit: 'KG', factor: 50 });
  });

  it('receives, sells and returns in boxes while the kardex counts pieces at the piece cost', async () => {
    const receipt = await ds.transaction((manager) =>
      inventory.receiveGoods(
        manager,
        organizationId,
        {
          reference: 'OC-UDM-1',
          sourceType: 'purchase_order_receipt',
          sourceId: '00000000-0000-4000-8000-0000000014a1',
          date: '2026-12-01',
          post: false,
          lines: [{ productId: chairId, quantity: 10, unitCost: 480, description: 'Sillas', stockFactor: 24 }],
        },
        null,
      ),
    );
    expect(receipt.stocked).toEqual([true]);
    let chair = await ds.getRepository(Product).findOneByOrFail({ id: chairId });
    expect(Number(chair.stock)).toBe(240);
    expect(Number(chair.cost)).toBe(20);
    const [kardexIn] = await ds.query(
      `SELECT "quantity"::float AS quantity, "cost"::float AS cost FROM "stock_movements" WHERE "organization_id" = $1 AND "product_id" = $2`,
      [organizationId, chairId],
    );
    expect(kardexIn).toEqual({ quantity: 240, cost: 20 });

    // Two boxes sold: 48 pieces leave, and the cost per box is 24 pieces' worth.
    const sold = await ds.transaction((manager) =>
      inventory.decreaseStock(chairId, 2, manager, organizationId, {
        reference: 'FAC-UDM-1',
        sourceType: 'invoice',
        sourceId: '00000000-0000-4000-8000-0000000014a2',
        stockFactor: 24,
      }),
    );
    expect(sold.unitCost).toBe(480);
    chair = await ds.getRepository(Product).findOneByOrFail({ id: chairId });
    expect(Number(chair.stock)).toBe(192);

    // One box comes back.
    const back = await ds.transaction((manager) =>
      inventory.increaseStock(chairId, 1, manager, organizationId, {
        reference: 'NC-UDM-1',
        sourceType: 'credit_note',
        sourceId: '00000000-0000-4000-8000-0000000014a3',
        stockFactor: 24,
      }),
    );
    expect(back.unitCost).toBe(480);
    chair = await ds.getRepository(Product).findOneByOrFail({ id: chairId });
    expect(Number(chair.stock)).toBe(216);

    // Returning two boxes to the supplier takes 48 pieces at 20, leaving the average untouched.
    await ds.transaction((manager) =>
      inventory.returnGoods(
        manager,
        organizationId,
        {
          reference: 'OC-UDM-1',
          sourceType: 'purchase_order_receipt',
          sourceId: '00000000-0000-4000-8000-0000000014a1',
          date: '2026-12-02',
          reason: 'Prueba',
          warehouseId,
          posted: false,
          lines: [{ productId: chairId, quantity: 2, unitCost: 480, stockFactor: 24 }],
        },
        null,
      ),
    );
    chair = await ds.getRepository(Product).findOneByOrFail({ id: chairId });
    expect(Number(chair.stock)).toBe(168);
    expect(Number(chair.cost)).toBe(20);
  });

  it('absorbs a price difference over the boxes still on the shelf and gives back the same units', async () => {
    await ds.transaction((manager) =>
      inventory.receiveGoods(
        manager,
        organizationId,
        {
          reference: 'OC-UDM-2',
          sourceType: 'purchase_order_receipt',
          sourceId: '00000000-0000-4000-8000-0000000014b1',
          date: '2026-12-01',
          post: false,
          lines: [{ productId: chairId, quantity: 5, unitCost: 480, description: 'Sillas', stockFactor: 24 }],
        },
        null,
      ),
    );
    // The bill says 504 a box instead of 480: 24 more for each of the 5 boxes.
    const [taken] = await ds.transaction((manager) =>
      inventory.absorbReceivedCostDifferences(manager, organizationId, [{ productId: chairId, quantity: 5, amount: 120, stockFactor: 24 }]),
    );
    expect(taken).toEqual({ absorbed: 120, units: 5 });
    let chair = await ds.getRepository(Product).findOneByOrFail({ id: chairId });
    expect(Number(chair.cost)).toBe(21);

    const [back] = await ds.transaction((manager) =>
      inventory.absorbReceivedCostDifferences(manager, organizationId, [{ productId: chairId, quantity: taken.units, amount: -120, stockFactor: 24 }]),
    );
    expect(back.absorbed).toBe(-120);
    chair = await ds.getRepository(Product).findOneByOrFail({ id: chairId });
    expect(Number(chair.cost)).toBe(20);
  });
});
