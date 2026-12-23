import type { EntityManager, EntityTarget, ObjectLiteral } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';

/**
 * Writes `changes` to a row this transaction has just read or written, and to `entity`.
 *
 * `save` reads the row back — and with it every line of a document — to find out what changed, which
 * its caller knows. For the columns named and nothing else; and not for a table the audit trail follows
 * (`FinancialAuditSubscriber`), which needs `save` to say what the row was before.
 *
 * The row is asked for by its id and its company, and a write that reaches none is an error: the caller
 * holds that row, so its absence means the entity is not what the caller believes.
 */
export async function updateInPlace<Entity extends ObjectLiteral & { organizationId: string }>(
  manager: EntityManager,
  target: EntityTarget<Entity>,
  entity: Entity,
  changes: Partial<Entity>,
): Promise<Entity> {
  const { affected } = await manager
    .createQueryBuilder()
    .update(target)
    .set(changes as QueryDeepPartialEntity<Entity>)
    .whereEntity(entity)
    .andWhere({ organizationId: entity.organizationId })
    .updateEntity(true)
    .execute();
  if (affected !== 1) throw new Error(`${manager.connection.getMetadata(target).tableName}: the row to write in place is not there`);
  return Object.assign(entity, changes);
}
