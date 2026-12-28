import { DataSource, EntityManager } from 'typeorm';
import { ProductKind, StockReservationStatus } from '@virtex/shared/types';
import { Product } from './entities/product.entity';
import { Warehouse } from '../supply-chain/entities/warehouse.entity';
import { StockLevel } from '../supply-chain/entities/stock-level.entity';
import { StockReservation } from './entities/stock-reservation.entity';
import { StockLedgerService, StockMove } from './stock-ledger.service';
import { StockReservationsService } from './stock-reservations.service';

/**
 * Goods set aside for documents that will take them later (audit 2026-11-07, INV-07), against
 * PostgreSQL: the reservation, what the warehouse can still sell, the document's own goods leaving,
 * the release, the passing to the invoice and the invariant `stock_levels.quantity_reserved =
 * Σ open reservations`.
 *
 * Identity rows are created by entity NAME: inventory does not import the organizations module.
 */
const DB_AVAILABLE = Boolean(process.env['DB_HOST'] && process.env['DB_NAME']);
const describeWithDb = DB_AVAILABLE ? describe : describe.skip;

describeWithDb('Stock reservations (INV-07)', () => {
  jest.setTimeout(60_000);
  let ds: DataSource;
  const ledger = new StockLedgerService();
  const reservations = new StockReservationsService(ledger);
  let organizationId: string;
  let capital: string;
  let santiago: string;
  let productId: string;
  let serviceId: string;

  const QUOTE = { sourceType: 'quote', sourceId: '00000000-0000-4000-8000-00000000c071', reference: 'COT-2026-000071' };
  const INVOICE = { sourceType: 'invoice', sourceId: '00000000-0000-4000-8000-0000000f0071', reference: 'FAC-2026-000071' };
  const OTHER = { sourceType: 'quote', sourceId: '00000000-0000-4000-8000-00000000c072', reference: 'COT-2026-000072' };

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
  });

  afterAll(async () => {
    await ds?.destroy();
  });

  beforeEach(async () => {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    organizationId = (await ds.getRepository('Organization').save({ legalName: `Reservas ${stamp}` })).id;
    const warehouses = ds.getRepository(Warehouse);
    capital = (await warehouses.save({ organizationId, name: 'Capital', isActive: true, isDefault: true } as Warehouse)).id;
    santiago = (await warehouses.save({ organizationId, name: 'Santiago', isActive: true, isDefault: false } as Warehouse)).id;
    const products = ds.getRepository(Product);
    productId = (
      await products.save({ organizationId, name: `Silla ${stamp}`, price: 500, cost: 300, stock: 0, kind: ProductKind.GOOD } as unknown as Product)
    ).id;
    serviceId = (
      await products.save({ organizationId, name: `Armado ${stamp}`, price: 100, cost: 0, stock: 0, kind: ProductKind.SERVICE } as unknown as Product)
    ).id;
  });

  afterEach(async () => {
    await ds.query(`DELETE FROM "stock_reservations" WHERE "organization_id" = $1`, [organizationId]);
    await ds.query(`DELETE FROM "stock_movements" WHERE "organization_id" = $1`, [organizationId]);
    await ds.query(`DELETE FROM "stock_levels" WHERE "organization_id" = $1`, [organizationId]);
    await ds.getRepository('Organization').delete({ id: organizationId });
  });

  const move = (warehouseId: string, quantity: number, extra: Partial<StockMove> = {}) =>
    ds.transaction((manager) =>
      ledger.move(manager, organizationId, {
        productId,
        warehouseId,
        quantity,
        type: quantity > 0 ? 'PURCHASE_RECEIPT' : 'SALE_DISPATCH',
        reference: 'prueba',
        sourceType: 'test',
        sourceId: null,
        ...extra,
      }),
    );
  const reserve = (demand: typeof QUOTE, quantity: number, warehouseId = capital) =>
    ds.transaction((manager) => reservations.reserve(manager, organizationId, demand, [{ productId, quantity }], { warehouseId }));
  const level = async (warehouseId = capital) => {
    const row = await ds.getRepository(StockLevel).findOneByOrFail({ organizationId, productId, warehouseId });
    return { onHand: Number(row.quantityOnHand), reserved: Number(row.quantityReserved) };
  };
  const rowsOf = (demand: { sourceType: string; sourceId: string }) =>
    ds.getRepository(StockReservation).find({ where: { organizationId, ...demand } });

  /** The invariant the ledger keeps by construction: the level's reserved = Σ open rows. */
  const expectInvariant = async () => {
    const drift = await ds.query(
      `SELECT l."warehouse_id", l."quantity_reserved"::numeric AS level, COALESCE(sum(r."quantity_open"), 0)::numeric AS open
         FROM "stock_levels" l
         LEFT JOIN "stock_reservations" r
           ON r."organization_id" = l."organization_id" AND r."product_id" = l."product_id"
          AND r."warehouse_id" = l."warehouse_id" AND r."status" = 'OPEN'
        WHERE l."organization_id" = $1
        GROUP BY l."warehouse_id", l."quantity_reserved"
       HAVING l."quantity_reserved" <> COALESCE(sum(r."quantity_open"), 0)`,
      [organizationId],
    );
    expect(drift).toEqual([]);
  };

  it('sets goods aside so another sale can take only what is left, and says how much that is', async () => {
    await move(capital, 5);
    expect(await reserve(QUOTE, 3)).toEqual([]);
    expect(await level()).toEqual({ onHand: 5, reserved: 3 });

    await expect(move(capital, -3)).rejects.toMatchObject({
      messageKey: 'inventory.stock_reserved_for_other_documents',
      params: expect.objectContaining({ available: 2, reserved: 3, quantity: 3 }),
    });
    await move(capital, -2);
    expect(await level()).toEqual({ onHand: 3, reserved: 3 });
    await expectInvariant();
  });

  it('reserves per warehouse: what Santiago promised does not hold back the capital', async () => {
    await move(capital, 5);
    await move(santiago, 5);
    await reserve(QUOTE, 5, santiago);
    await move(capital, -5);
    await expect(move(santiago, -1)).rejects.toMatchObject({ messageKey: 'inventory.stock_reserved_for_other_documents' });
  });

  it('lets the document take its own goods, consuming its reservation', async () => {
    await move(capital, 3);
    await reserve(QUOTE, 3);
    await move(capital, -3, { sourceType: QUOTE.sourceType, sourceId: QUOTE.sourceId });

    expect(await level()).toEqual({ onHand: 0, reserved: 0 });
    const [row] = await rowsOf(QUOTE);
    expect(row).toMatchObject({ status: StockReservationStatus.FULFILLED, quantityOpen: 0, quantityConsumed: 3, closeReason: 'consumed' });
    await expectInvariant();
  });

  it('sets aside only what is free, and returns the shortfall rather than refusing or over-promising', async () => {
    await move(capital, 5);
    const short = await reserve(QUOTE, 8);
    expect(short).toEqual([
      expect.objectContaining({ productId, warehouseId: capital, requested: 8, setAside: 5, onHand: 5, shortfall: 3 }),
    ]);
    // Everything there is promised: nothing is left for anyone else, and the books never show more
    // reserved than held.
    expect(await level()).toEqual({ onHand: 5, reserved: 5 });
    await expect(move(capital, -1)).rejects.toMatchObject({ messageKey: 'inventory.stock_reserved_for_other_documents' });

    // A second document finds nothing free: told so, and no empty row is left behind.
    expect(await reserve(OTHER, 2)).toEqual([expect.objectContaining({ requested: 2, setAside: 0, shortfall: 2 })]);
    expect(await rowsOf(OTHER)).toEqual([]);
    expect(await level()).toEqual({ onHand: 5, reserved: 5 });
    await expectInvariant();
  });

  it('does not let a count or a write-off wait for a promise: the shortfall shows instead', async () => {
    await move(capital, 5);
    await reserve(QUOTE, 4);
    await move(capital, -3, { type: 'ADJUSTMENT' });
    expect(await level()).toEqual({ onHand: 2, reserved: 4 });
  });

  it('keeps reserved goods out of a transfer and a return to the supplier', async () => {
    await move(capital, 5);
    await reserve(QUOTE, 5);
    await expect(move(capital, -1, { type: 'TRANSFER_OUT' })).rejects.toMatchObject({
      messageKey: 'inventory.stock_reserved_for_other_documents',
    });
    await expect(move(capital, -1, { type: 'PURCHASE_RETURN' })).rejects.toMatchObject({
      messageKey: 'inventory.stock_reserved_for_other_documents',
    });
    // A correction declared as such goes through.
    await move(capital, -1, { reservations: 'override' });
    expect(await level()).toEqual({ onHand: 4, reserved: 5 });
  });

  it('gives the goods back on release, once', async () => {
    await move(capital, 5);
    await reserve(QUOTE, 3);
    await ds.transaction((manager) => reservations.release(manager, organizationId, QUOTE, 'rejected'));
    await ds.transaction((manager) => reservations.release(manager, organizationId, QUOTE, 'rejected'));

    expect(await level()).toEqual({ onHand: 5, reserved: 0 });
    const [row] = await rowsOf(QUOTE);
    expect(row).toMatchObject({ status: StockReservationStatus.RELEASED, quantityReleased: 3, closeReason: 'rejected' });
    await move(capital, -5);
    await expectInvariant();
  });

  it('passes the reservation to the invoice, which consumes it and gives back what it did not take', async () => {
    await move(capital, 5);
    await reserve(QUOTE, 4);
    await ds.transaction((manager) => reservations.transfer(manager, organizationId, QUOTE, INVOICE));
    // The quote keeps the record that it held them, and until when; the invoice holds them now.
    const [passed] = await rowsOf(QUOTE);
    expect(passed).toMatchObject({
      status: StockReservationStatus.TRANSFERRED,
      quantity: 4,
      quantityOpen: 0,
      quantityTransferred: 4,
      closeReason: 'transferred',
    });
    expect(passed.closedAt).toBeInstanceOf(Date);
    expect(await level()).toEqual({ onHand: 5, reserved: 4 });
    await expectInvariant();

    // The draft was reduced to 3 before issuing: 3 leave, 1 is given back on settling.
    await ds.transaction(async (manager: EntityManager) => {
      await ledger.move(manager, organizationId, {
        productId,
        warehouseId: capital,
        quantity: -3,
        type: 'SALE_DISPATCH',
        reference: INVOICE.reference,
        sourceType: INVOICE.sourceType,
        sourceId: INVOICE.sourceId,
      });
      await reservations.settle(manager, organizationId, INVOICE);
    });

    expect(await level()).toEqual({ onHand: 2, reserved: 0 });
    const [row] = await rowsOf(INVOICE);
    expect(row).toMatchObject({
      status: StockReservationStatus.FULFILLED,
      quantity: 4,
      quantityConsumed: 3,
      quantityReleased: 1,
      quantityOpen: 0,
      closeReason: 'issued',
      reference: INVOICE.reference,
    });
    await expectInvariant();
  });

  it('keeps one open row per document, product and warehouse, however many lines name it', async () => {
    await move(capital, 10);
    await ds.transaction((manager) =>
      reservations.reserve(
        manager,
        organizationId,
        QUOTE,
        [
          { productId, quantity: 1 },
          { productId, quantity: 2 },
          { productId: serviceId, quantity: 5 },
        ],
        { warehouseId: capital },
      ),
    );
    await reserve(QUOTE, 1);
    const rows = await rowsOf(QUOTE);
    // The service holds no stock and sets nothing aside.
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ productId, quantity: 4, quantityOpen: 4 });
    expect(await level()).toEqual({ onHand: 10, reserved: 4 });
  });

  it('serialises a reservation and a sale racing for the same goods', async () => {
    await move(capital, 5);
    const outcomes = await Promise.allSettled([reserve(QUOTE, 3), move(capital, -4), reserve(OTHER, 2)]);
    const { onHand, reserved } = await level();
    // Whatever the order, nothing reserved was sold: what is left covers every open promise that
    // was made while the goods were there, and the books agree with the rows.
    expect(onHand).toBeGreaterThanOrEqual(1);
    expect(outcomes.filter((o) => o.status === 'rejected').every((o) => /reserved_for_other|not_enough/.test(String((o as PromiseRejectedResult).reason?.messageKey)))).toBe(true);
    expect(reserved).toBeGreaterThan(0);
    // Nothing was promised that was not there when promised.
    expect(reserved).toBeLessThanOrEqual(onHand);
    await expectInvariant();
  });

  it('says what each warehouse can still sell — what the till shows — and where a document reads it', async () => {
    await move(capital, 5);
    await move(santiago, 2);
    await reserve(QUOTE, 3);
    await reserve(OTHER, 4, santiago);
    const available = (warehouseId: string) => ds.transaction((manager) => ledger.availableIn(manager, organizationId, warehouseId));
    expect((await available(capital)).get(productId)).toBe(2);
    // Promised beyond what is there: nothing to sell, never a negative figure.
    expect((await available(santiago)).get(productId)).toBe(0);
    // A product the warehouse never held is simply absent: the till reads it as 0.
    expect((await available(capital)).has(serviceId)).toBe(false);

    const where = (place: { warehouseId?: string }) => ds.transaction((manager) => ledger.findWarehouse(manager, organizationId, place));
    expect(await where({})).toBe(capital);
    expect(await where({ warehouseId: santiago })).toBe(santiago);
  });

  it('reads where a company without warehouses would sell from without creating one', async () => {
    const empty = (await ds.getRepository('Organization').save({ legalName: `Sin almacenes ${Date.now()}` })).id;
    try {
      expect(await ds.transaction((manager) => ledger.findWarehouse(manager, empty, {}))).toBeNull();
      expect(await ds.getRepository(Warehouse).countBy({ organizationId: empty })).toBe(0);
    } finally {
      await ds.getRepository('Organization').delete({ id: empty });
    }
  });

  it('refuses a level whose reserved quantity would go negative (CHECK)', async () => {
    await move(capital, 1);
    await expect(
      ds.query(`UPDATE "stock_levels" SET "quantity_reserved" = -1 WHERE "organization_id" = $1 AND "product_id" = $2`, [
        organizationId,
        productId,
      ]),
    ).rejects.toThrow(/CHK_stock_levels_quantity_reserved/);
  });
});
