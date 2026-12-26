import { EntityManager } from 'typeorm';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { firstComeFirstServed } from '../shared/database/first-come-first-served';
import { Product } from './entities/product.entity';
import { StockLedgerService } from './stock-ledger.service';

/**
 * Two documents at once over the same goods (R-15). Each one keeps what it has taken until it commits:
 * taken in another order, or with another strength, they wait for each other and PostgreSQL ends one.
 */
describeWithDb('stock under contention, against the real schema', () => {
  jest.setTimeout(60_000);
  const ledger = new StockLedgerService();
  let db: AppRoleHarness;
  let organizationId: string;
  let products: string[];

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'contention');
  });
  afterAll(() => dropTestOrganization(db.admin, organizationId));

  beforeEach(async () => {
    const saved = await db.admin.getRepository(Product).save(
      ['Cemento', 'Varilla'].map((name) => ({ organizationId, name: `${name} ${Date.now()}`, price: 100, cost: 40, stock: 0 }) as Product),
    );
    products = saved.map(({ id }) => id);
    await db.uow.within(organizationId, () =>
      db.uow.transaction(async (manager) => {
        for (const id of products) await take(manager, id, 100);
      }),
    );
  });

  const take = async (manager: EntityManager, productId: string, quantity = -1) =>
    ledger.move(manager, organizationId, {
      productId,
      warehouseId: await ledger.resolveWarehouse(manager, organizationId),
      quantity,
      type: 'ADJUSTMENT',
      reference: 'contention',
      sourceType: 'test',
      sourceId: null,
    });

  const left = async () => {
    const rows: Array<{ id: string; stock: string }> = await db.admin.query(`SELECT id, stock FROM products WHERE id = ANY($1)`, [products]);
    return products.map((id) => Number(rows.find((row) => row.id === id)?.stock));
  };

  /** Lets as many callers past as it was made for, once all of them have arrived. */
  const meeting = (size: number) => {
    let arrived = 0;
    let open: () => void = () => undefined;
    const opened = new Promise<void>((resolve) => (open = resolve));
    return () => {
      if (++arrived === size) open();
      return opened;
    };
  };

  it('two documents with the same goods in opposite orders both go through', () =>
    db.asTenant(organizationId, async () => {
      const together = meeting(2);
      // Each document is the application's, on a connection of its own: two people at two tills.
      const ring = (order: string[]) =>
        db.asTenant(organizationId, () =>
          db.uow.transaction(async (manager) => {
            await together();
            await ledger.hold(manager, organizationId, order);
            for (const id of order) {
              await take(manager, id);
              // Long enough for the other to be holding its first one, if it could.
              await new Promise((resolve) => setTimeout(resolve, 60));
            }
          }),
        );
      await Promise.all([ring(products), ring([...products].reverse())]);
      expect(await left()).toEqual([98, 98]);
    }));

  it('two documents that already refer to the product can both take it', () =>
    db.asTenant(organizationId, async () => {
      const together = meeting(2);
      await Promise.all(
        [1, 2].map(() =>
          db.asTenant(organizationId, () =>
            db.uow.transaction(async (manager) => {
              // What inserting an invoice's line does to the product it names.
              await manager.query(`SELECT 1 FROM products WHERE id = $1 FOR KEY SHARE`, [products[0]]);
              await together();
              await take(manager, products[0]);
            }),
          ),
        ),
      );
      expect((await left())[0]).toBe(98);
    }));

  it('holds nothing for a document without goods, and does not mind a product twice', () =>
    db.asTenant(organizationId, async () => {
      await db.uow.transaction(async (manager) => {
        const asked = jest.spyOn(manager, 'query');
        await ledger.hold(manager, organizationId, [null, undefined]);
        expect(asked).not.toHaveBeenCalled();
        await ledger.hold(manager, organizationId, [products[0], products[0], null]);
        expect(asked).toHaveBeenCalledTimes(2);
      });
    }));

  it('serves who waits in order of arrival, however many come after', () =>
    db.asTenant(organizationId, async () => {
      const served: number[] = [];
      const turn = async (place: number) => {
        const runner = db.admin.createQueryRunner();
        await runner.connect();
        await runner.startTransaction();
        const [{ pid }] = await runner.query(`SELECT pg_backend_pid() AS pid`);
        const done = firstComeFirstServed(runner.manager, [`test:${organizationId}`]).then(async () => {
          served.push(place);
          await runner.commitTransaction();
          await runner.release();
        });
        return { pid: Number(pid), done };
      };
      const waiting = async (pid: number) => {
        for (;;) {
          const [{ waits }] = await db.admin.query(`SELECT EXISTS (SELECT 1 FROM pg_locks WHERE pid = $1 AND NOT granted) AS waits`, [pid]);
          if (waits) return;
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
      };
      const everyone: Array<Promise<void>> = [];
      await db.admin.transaction(async (manager) => {
        await firstComeFirstServed(manager, [`test:${organizationId}`]);
        for (let place = 0; place < 6; place++) {
          const { pid, done } = await turn(place);
          await waiting(pid);
          everyone.push(done);
        }
      });
      await Promise.all(everyone);
      expect(served).toEqual([0, 1, 2, 3, 4, 5]);
    }));

  it('two that wait for the same things in opposite orders do not wait for each other', () =>
    db.asTenant(organizationId, async () => {
      const names = [`a:${organizationId}`, `b:${organizationId}`];
      const together = meeting(2);
      const wait = (order: string[]) =>
        db.admin.transaction(async (manager) => {
          await together();
          await firstComeFirstServed(manager, order);
        });
      for (let round = 0; round < 20; round++) await Promise.all([wait(names), wait([...names].reverse())]);
    }));

  afterAll(() => db?.close());
});
