import type { INestApplicationContext } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { TenantUnitOfWork } from '../../../apps/backend/api/src/app/shared/tenancy/tenant-unit-of-work';

/**
 * Runs `work` as one company, in a unit of work of its own, and hands it that unit's manager.
 *
 * The only way the tools act as a company (`verify:data-access` refuses `runAsTenantJob` under
 * `tools/`). `work` gets the manager of the unit's connection, the one stamped with the company:
 * SQL sent through `db` is read and written under that company's row-level policies, as the API
 * reads and writes it. Services called inside reach the same connection through the unit of work.
 *
 * The application's `DataSource` is not that connection. `DataSource.query` takes a pooled
 * connection for the statement, with no company: as the schema owner it sees every company, so a
 * check passes for the wrong reason, and as `virtex_app` it sees nothing.
 */
export function asCompany<T>(
  app: Pick<INestApplicationContext, 'get'>,
  organizationId: string,
  work: (db: EntityManager) => Promise<T>,
): Promise<T> {
  const uow = app.get(TenantUnitOfWork);
  return uow.run(organizationId, () => work(uow.tenantManager()));
}

/**
 * Runs `work` as one person and no company, in a unit of work of its own, and hands it that
 * unit's manager: what the person reads of their own — an event of theirs that belongs to no
 * company, say — under the person's policies (AUDIT-008).
 */
export function asPerson<T>(
  app: Pick<INestApplicationContext, 'get'>,
  userId: string,
  work: (db: EntityManager) => Promise<T>,
): Promise<T> {
  const uow = app.get(TenantUnitOfWork);
  return uow.asPerson(userId, () => work(uow.manager));
}
