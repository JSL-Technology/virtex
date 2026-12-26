import { EntityManager } from 'typeorm';
import { lockRow } from './row-lock';

describe('lockRow', () => {
  const entity = class Order {};
  const managerWith = (active: boolean, found: unknown) => {
    const findOne = jest.fn(async () => found);
    const manager = {
      queryRunner: { isTransactionActive: active },
      connection: { getMetadata: () => ({ primaryColumns: [{ propertyName: 'id' }] }) },
      findOne,
    } as unknown as EntityManager;
    return { manager, findOne };
  };

  it('refuses to run outside a transaction, where the lock would end with the statement', async () => {
    const { manager, findOne } = managerWith(false, { id: 'a' });
    await expect(lockRow(manager, entity, { id: 'a' } as never)).rejects.toThrow(/inside a transaction/);
    expect(findOne).not.toHaveBeenCalled();
  });

  it('reads only the key, FOR UPDATE, and says whether the row exists', async () => {
    const { manager, findOne } = managerWith(true, { id: 'a' });
    await expect(lockRow(manager, entity, { id: 'a' } as never)).resolves.toBe(true);
    expect(findOne).toHaveBeenCalledWith(entity, {
      where: { id: 'a' },
      select: { id: true },
      relations: {},
      loadEagerRelations: false,
      lock: { mode: 'pessimistic_write' },
    });

    const missing = managerWith(true, null);
    await expect(lockRow(missing.manager, entity, { id: 'b' } as never)).resolves.toBe(false);
  });
});
