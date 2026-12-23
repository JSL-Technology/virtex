import type { EntityManager, EntitySubscriberInterface, EntityTarget, ObjectLiteral, QueryRunner } from 'typeorm';
import { currentOrganizationId } from '../tenancy/tenant-context';

const memory = new WeakMap<QueryRunner, Map<string, Promise<unknown>>>();

/**
 * Something a document needs in several places and that does not change while it is issued — the
 * company's own row, its settings, its journals — read once for the whole transaction.
 *
 * A till sale read its company's row fifteen times and its settings five, most of them while it held
 * the fiscal number the next sale was waiting for. With the database a millisecond away, that wait is
 * what a company's sales per second come down to (R-15).
 *
 * It lasts as long as the transaction and no longer, and a write to `target` through TypeORM on that
 * transaction ends it sooner. Outside a transaction it reads every time. Not for a row somebody locks,
 * nor for one written in raw SQL and read again. What it returns is shared: read it, do not change it.
 */
export function onceInTransaction<T>(
  manager: EntityManager,
  target: EntityTarget<ObjectLiteral>,
  key: string,
  read: () => Promise<T>,
): Promise<T> {
  const runner = manager.queryRunner;
  if (!runner?.isTransactionActive) return read();
  const { subscribers } = manager.connection;
  if (!subscribers.includes(forgetting)) subscribers.push(forgetting);

  let known = memory.get(runner);
  if (!known) memory.set(runner, (known = new Map()));
  // What row-level security lets through depends on the company the connection is speaking for.
  const name = [manager.connection.getMetadata(target).tableName, currentOrganizationId() ?? '', key].join('|');
  const before = known.get(name);
  if (before) return before as Promise<T>;
  const value = read();
  known.set(name, value);
  value.catch(() => known.delete(name));
  return value;
}

const forgetAll = ({ queryRunner }: { queryRunner: QueryRunner }) => void memory.delete(queryRunner);

const forgetTable = ({ queryRunner, metadata }: { queryRunner: QueryRunner; metadata: { tableName: string } }) => {
  const known = memory.get(queryRunner);
  if (!known) return;
  for (const name of known.keys()) if (name.startsWith(`${metadata.tableName}|`)) known.delete(name);
};

/** Installed on a data source the first time something is remembered on it. */
const forgetting: EntitySubscriberInterface = {
  afterTransactionStart: forgetAll,
  afterTransactionCommit: forgetAll,
  afterTransactionRollback: forgetAll,
  afterInsert: forgetTable,
  afterUpdate: forgetTable,
  afterRemove: forgetTable,
  afterSoftRemove: forgetTable,
  afterRecover: forgetTable,
};
