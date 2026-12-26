import type { EntityManager } from 'typeorm';
import type { IntegrationEventType } from '../../contracts/integration-events/integration-events.contract';

/**
 * Tells the company's other programs that something happened (ADR-0009): the event is written in
 * the caller's transaction, one delivery per endpoint that asked for it, and sent afterwards.
 *
 * In the same transaction because either alone would lie: sent before the commit, a program learns
 * of an invoice that was rolled back; written after it, a crash in between loses the event for
 * good. Nothing is written, and `data` is not even built, for a company nobody listens to.
 */
export async function publishIntegrationEvent(
  manager: EntityManager,
  organizationId: string,
  type: IntegrationEventType,
  data: () => object | Promise<object>,
): Promise<void> {
  if (!(await hasListener(manager, organizationId, type))) return;
  await manager.query(`SELECT "virtex_publish_integration_event"($1, $2, $3::jsonb)`, [organizationId, type, JSON.stringify(await data())]);
}

async function hasListener(manager: EntityManager, organizationId: string, type: string): Promise<boolean> {
  const rows: unknown[] = await manager.query(
    `SELECT 1 FROM "webhook_endpoints" WHERE "organization_id" = $1 AND $2 = ANY("events") LIMIT 1`,
    [organizationId, type],
  );
  return rows.length > 0;
}
