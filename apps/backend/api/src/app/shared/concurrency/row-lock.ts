import { EntityManager, EntityTarget, FindOptionsWhere, ObjectLiteral } from 'typeorm';

/**
 * Lock one document's row for the rest of the transaction (`SELECT … FOR UPDATE`), and say whether
 * it exists.
 *
 * Use it at the start of any change that depends on what the document says now (a status
 * transition, an approval, an edit): two such changes on the same document then run one after the
 * other, and the second reads the first's outcome instead of overwriting it.
 *
 * Only the key is read, and no relation — eager ones included (`loadEagerRelations: false`): Postgres
 * refuses `FOR UPDATE` on the nullable side of an outer join, and an entity with an eager relation
 * (an invoice and its lines) would otherwise be joined in. The caller loads the document, with its
 * relations, afterwards — inside the same transaction, where the lock holds.
 */
export async function lockRow<T extends ObjectLiteral>(
  manager: EntityManager,
  target: EntityTarget<T>,
  where: FindOptionsWhere<T>,
): Promise<boolean> {
  if (!manager.queryRunner?.isTransactionActive) {
    // Outside a transaction the lock is released as soon as the statement ends: it protects nothing.
    throw new Error('lockRow must run inside a transaction');
  }
  const metadata = manager.connection.getMetadata(target);
  const select = Object.fromEntries(metadata.primaryColumns.map((column) => [column.propertyName, true]));
  const row = await manager.findOne(target, {
    where,
    select,
    relations: {},
    loadEagerRelations: false,
    lock: { mode: 'pessimistic_write' },
  } as never);
  return row !== null;
}
