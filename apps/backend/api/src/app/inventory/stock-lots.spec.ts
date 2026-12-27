import { DataSource } from 'typeorm';
import { ProductKind, TrackingMethod } from '@virtex/shared/types';
import { Product } from './entities/product.entity';
import { Warehouse } from '../supply-chain/entities/warehouse.entity';
import { StockLedgerService, StockMove } from './stock-ledger.service';
import { lotsInStockUnits, normaliseDocumentLots } from './contracts/stock-lots.contract';

/**
 * Lots and serial numbers in the stock ledger (V4), against the database: what the HTTP verifier
 * (`verify:stock-lots`) cannot show — two transactions racing for the same lot or the last serial,
 * a reversal that would give back more than its document moved, and the value of a movement split
 * across its lots to the cent.
 */
const DB_AVAILABLE = Boolean(process.env['DB_HOST'] && process.env['DB_NAME']);
const describeWithDb = DB_AVAILABLE ? describe : describe.skip;

describe('lots on a document line', () => {
  it('normalises the codes it is given: trimmed, in capitals, blank as none', () => {
    expect(normaliseDocumentLots([{ code: '  ab-12 ', quantity: 2 }, { code: '   ', lotId: null, quantity: 1 }])).toEqual([
      expect.objectContaining({ code: 'AB-12', quantity: 2 }),
      { quantity: 1 },
    ]);
    expect(normaliseDocumentLots(undefined)).toBeNull();
    expect(normaliseDocumentLots([])).toBeNull();
  });

  it('converts them to stock units with the factor the line froze', () => {
    expect(lotsInStockUnits([{ code: 'A', quantity: 2 }, { code: 'B', quantity: 0.5 }], 24)).toEqual([
      expect.objectContaining({ code: 'A', quantity: 48 }),
      expect.objectContaining({ code: 'B', quantity: 12 }),
    ]);
    expect(lotsInStockUnits(null, 24)).toEqual([]);
    expect(lotsInStockUnits([{ code: 'A', quantity: 3 }], null)).toEqual([expect.objectContaining({ quantity: 3 })]);
  });
});

describeWithDb('Lots and serial numbers in the stock ledger', () => {
  jest.setTimeout(60_000);
  let ds: DataSource;
  const ledger = new StockLedgerService();
  let organizationId: string;
  let warehouseId: string;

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
      extra: { max: 6 },
    });
    await ds.initialize();
  });

  afterAll(async () => {
    await ds?.destroy();
  });

  beforeEach(async () => {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    organizationId = (await ds.getRepository('Organization').save({ legalName: `Lotes ${stamp}` })).id;
    warehouseId = (
      await ds.getRepository(Warehouse).save({ organizationId, name: 'Principal', isActive: true, isDefault: true } as Warehouse)
    ).id;
  });

  afterEach(async () => {
    await ds.query(`DELETE FROM "stock_movements" WHERE "organization_id" = $1`, [organizationId]);
    await ds.query(`DELETE FROM "stock_lot_levels" WHERE "organization_id" = $1`, [organizationId]);
    await ds.query(`DELETE FROM "stock_lots" WHERE "organization_id" = $1`, [organizationId]);
    await ds.query(`DELETE FROM "stock_levels" WHERE "organization_id" = $1`, [organizationId]);
    await ds.getRepository('Organization').delete({ id: organizationId });
  });

  const newProduct = async (trackingMethod: TrackingMethod, tracksExpiry = false) =>
    (
      await ds.getRepository(Product).save({
        organizationId,
        name: `Producto ${trackingMethod} ${Math.random().toString(36).slice(2, 6)}`,
        price: 100,
        cost: 10,
        stock: 0,
        kind: ProductKind.GOOD,
        trackingMethod,
        tracksExpiry,
      } as unknown as Product)
    ).id;

  const move = (productId: string, fields: Partial<StockMove> & Pick<StockMove, 'quantity' | 'type'>) =>
    ds.transaction((manager) =>
      ledger.move(manager, organizationId, {
        productId,
        warehouseId,
        reference: 'prueba',
        sourceType: 'test',
        sourceId: null,
        ...fields,
      }),
    );

  const lotLevels = (productId: string) =>
    ds.query(
      `SELECT lot."code", lvl."quantity_on_hand"::float AS "quantity"
         FROM "stock_lot_levels" lvl JOIN "stock_lots" lot ON lot."id" = lvl."lot_id"
        WHERE lvl."product_id" = $1 ORDER BY lot."code"`,
      [productId],
    ) as Promise<Array<{ code: string; quantity: number }>>;

  it('two receipts racing to create the same new lot end up in one lot holding both', async () => {
    const productId = await newProduct(TrackingMethod.LOT);
    await Promise.all([
      move(productId, { quantity: 5, type: 'PURCHASE_RECEIPT', unitCost: 10, lots: [{ code: 'L-1', quantity: 5 }] }),
      move(productId, { quantity: 7, type: 'PURCHASE_RECEIPT', unitCost: 10, lots: [{ code: 'L-1', quantity: 7 }] }),
    ]);
    expect(await lotLevels(productId)).toEqual([{ code: 'L-1', quantity: 12 }]);
    expect(await ledger.balance(ds.manager, productId, warehouseId)).toBe(12);
  });

  it('two sales racing for the last serial: one gets it, the other is refused and moves nothing', async () => {
    const productId = await newProduct(TrackingMethod.SERIAL_NUMBER);
    await move(productId, { quantity: 1, type: 'PURCHASE_RECEIPT', unitCost: 10, lots: [{ code: 'IMEI-1', quantity: 1 }] });
    const sell = () => move(productId, { quantity: -1, type: 'SALE_DISPATCH', lots: [{ code: 'IMEI-1', quantity: 1 }] });
    const results = await Promise.allSettled([sell(), sell()]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      reason: expect.objectContaining({ messageKey: expect.stringMatching(/^inventory\.(not_enough_lot_stock|not_enough_stock_in_warehouse)$/) }),
    });
    expect(await lotLevels(productId)).toEqual([{ code: 'IMEI-1', quantity: 0 }]);
    expect(await ledger.balance(ds.manager, productId, warehouseId)).toBe(0);
  });

  describe('goods a till sold without connection: they left, whatever the books say', () => {
    const gone = (productId: string, quantity: number, codes: string[] = []) =>
      move(productId, { quantity: -quantity, type: 'SALE_DISPATCH', alreadyLeft: true, ...(codes.length ? { lots: codes.map((code) => ({ code, quantity: quantity / codes.length })) } : {}) });
    const receive = (productId: string, lots: Array<{ code: string; quantity: number; expiryDate?: string }>) =>
      move(productId, { quantity: lots.reduce((sum, lot) => sum + lot.quantity, 0), type: 'PURCHASE_RECEIPT', unitCost: 10, lots });

    it('takes the lot the ticket names below zero, and writes down one the books never saw arrive', async () => {
      const productId = await newProduct(TrackingMethod.LOT);
      await receive(productId, [{ code: 'A', quantity: 2 }]);
      await gone(productId, 3, ['A']);
      await gone(productId, 1, ['nuevo']);
      expect(await lotLevels(productId)).toEqual([{ code: 'A', quantity: -1 }, { code: 'NUEVO', quantity: -1 }]);
      expect(await ledger.balance(ds.manager, productId, warehouseId)).toBe(-2);
    });

    it('takes a lot the ticket names though it is expired or recalled: the customer has it', async () => {
      const productId = await newProduct(TrackingMethod.LOT, true);
      await receive(productId, [{ code: 'VENCIDO', quantity: 1, expiryDate: '2026-01-31' }]);
      const sell = (alreadyLeft: boolean) => move(productId, { quantity: -1, type: 'SALE_DISPATCH', lots: [{ code: 'VENCIDO', quantity: 1 }], alreadyLeft });
      await expect(sell(false)).rejects.toMatchObject({ messageKey: 'inventory.lot_expired' });
      await sell(true);
      expect(await lotLevels(productId)).toEqual([{ code: 'VENCIDO', quantity: 0 }]);
    });

    it('takes, when none is named, those that may be sold, then the others, then the last one below zero', async () => {
      const productId = await newProduct(TrackingMethod.LOT, true);
      await receive(productId, [
        { code: 'VENCIDO', quantity: 2, expiryDate: '2026-01-31' },
        { code: 'BUENO', quantity: 2, expiryDate: '2099-12-31' },
      ]);
      const first = await gone(productId, 3);
      expect(first.lots.map((lot) => [lot.code, lot.quantity])).toEqual([['BUENO', -2], ['VENCIDO', -1]]);
      await gone(productId, 4);
      expect(await lotLevels(productId)).toEqual([{ code: 'BUENO', quantity: 0 }, { code: 'VENCIDO', quantity: -3 }]);
      // None left anywhere: it is charged to the last lot received, for a count to find.
      await gone(productId, 1);
      expect((await lotLevels(productId)).reduce((sum, lot) => sum + lot.quantity, 0)).toBe(-4);
      expect(await ledger.balance(ds.manager, productId, warehouseId)).toBe(-4);
    });

    it('does not guess a serial number, nor a lot of a product that never had one: the kardex says how many', async () => {
      const serial = await newProduct(TrackingMethod.SERIAL_NUMBER);
      await receive(serial, [{ code: 'IMEI-1', quantity: 1 }]);
      expect((await gone(serial, 1)).lots).toEqual([]);
      expect(await lotLevels(serial)).toEqual([{ code: 'IMEI-1', quantity: 1 }]);
      const virgin = await newProduct(TrackingMethod.LOT);
      expect((await gone(virgin, 2)).lots).toEqual([]);
      for (const [productId, quantity] of [[serial, -1], [virgin, -2]] as const) {
        const rows: Array<{ lot: string | null; quantity: number }> = await ds.query(
          `SELECT "lot_id" AS "lot", "quantity"::float AS "quantity" FROM "stock_movements" WHERE "product_id" = $1 AND "type" = 'SALE_DISPATCH'`, [productId],
        );
        expect(rows).toEqual([{ lot: null, quantity }]);
      }
    });
  });

  it('a reversal gives back the lots its document took, and never more than it took', async () => {
    const productId = await newProduct(TrackingMethod.LOT);
    await move(productId, { quantity: 3, type: 'PURCHASE_RECEIPT', unitCost: 10, lots: [{ code: 'A', quantity: 3 }] });
    await move(productId, { quantity: 3, type: 'PURCHASE_RECEIPT', unitCost: 10, lots: [{ code: 'B', quantity: 3 }] });
    // An invoice that names no lot takes A (no expiry: by age) then B.
    const invoice = { sourceType: 'invoice', sourceId: '00000000-0000-4000-8000-000000000001' };
    const sold = await move(productId, { quantity: -4, type: 'SALE_DISPATCH', ...invoice });
    expect(sold.lots.map((lot) => [lot.code, lot.quantity])).toEqual([['A', -3], ['B', -1]]);

    const back = (quantity: number) =>
      move(productId, { quantity, type: 'SALE_RETURN', sourceType: 'credit_note', sourceId: null, reverseOf: invoice });
    const first = await back(2);
    expect(first.lots.reduce((sum, lot) => sum + lot.quantity, 0)).toBe(2);
    const second = await back(2);
    expect(second.lots.reduce((sum, lot) => sum + lot.quantity, 0)).toBe(2);
    // The invoice took 4 and 4 came back: a fifth unit has no lot to return to.
    await expect(back(1)).rejects.toMatchObject({ messageKey: 'inventory.lot_required' });
    expect(await lotLevels(productId)).toEqual([
      { code: 'A', quantity: 3 },
      { code: 'B', quantity: 3 },
    ]);
  });

  it('splits the value of a movement across its lots to the cent, the remainder on the last', async () => {
    const productId = await newProduct(TrackingMethod.LOT);
    await move(productId, {
      quantity: 3,
      type: 'PURCHASE_RECEIPT',
      unitCost: 33.33,
      value: 100,
      lots: [
        { code: 'X', quantity: 1 },
        { code: 'Y', quantity: 1 },
        { code: 'Z', quantity: 1 },
      ],
    });
    const rows: Array<{ value: string }> = await ds.query(
      `SELECT "value"::text AS "value" FROM "stock_movements" WHERE "product_id" = $1 ORDER BY "date", "id"`,
      [productId],
    );
    const values = rows.map((row) => Number(row.value));
    expect(values.reduce((sum, value) => sum + value, 0)).toBeCloseTo(100, 6);
    expect([...values].sort()).toEqual([33.33, 33.33, 33.34]);
  });

  it('refuses lots for a product that keeps none, and a lot for a product it does not belong to', async () => {
    const plain = await newProduct(TrackingMethod.NONE);
    await expect(
      move(plain, { quantity: 1, type: 'PURCHASE_RECEIPT', unitCost: 1, lots: [{ code: 'A', quantity: 1 }] }),
    ).rejects.toMatchObject({ messageKey: 'inventory.product_not_lot_tracked' });

    const first = await newProduct(TrackingMethod.LOT);
    const second = await newProduct(TrackingMethod.LOT);
    const received = await move(first, { quantity: 1, type: 'PURCHASE_RECEIPT', unitCost: 1, lots: [{ code: 'A', quantity: 1 }] });
    await move(second, { quantity: 1, type: 'PURCHASE_RECEIPT', unitCost: 1, lots: [{ code: 'B', quantity: 1 }] });
    await expect(
      move(second, { quantity: -1, type: 'SALE_DISPATCH', lots: [{ lotId: received.lots[0].lotId, quantity: 1 }] }),
    ).rejects.toMatchObject({ messageKey: 'inventory.lot_not_found' });
  });
});
