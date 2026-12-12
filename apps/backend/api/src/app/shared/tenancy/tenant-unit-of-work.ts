import { Injectable } from '@nestjs/common';
import { EntityManager, EntityTarget, ObjectLiteral, Repository } from 'typeorm';
import { currentTenantStore } from './tenant-context';

/**
 * The tenant's connection, asked for by name (ARQ-13).
 *
 * Existing code reaches its tenant through `tenant-repository.patch.ts`: `@InjectRepository` and
 * `DataSource.transaction` are rebound to the request's connection behind their back. That stays —
 * it is what makes 91 services safe without editing them — but it is a property of a library's
 * insides, and new code should not add to what depends on it. A service written now takes this
 * instead and says what it means: "the connection of the company this request is for".
 *
 * It fails closed. Outside a request or a tenant job there is no tenant, and instead of quietly
 * falling back to a pooled connection (zero rows under row-level security, or every row for a
 * privileged role) it refuses with a message that names the mistake.
 */
@Injectable()
export class TenantUnitOfWork {
  /** The company this unit of work is for. */
  organizationId(): string {
    return this.store().organizationId;
  }

  /** The tenant-bound manager: every query on it runs on the request's connection. */
  manager(): EntityManager {
    return this.store().manager;
  }

  /** A repository on the tenant-bound manager. */
  repository<E extends ObjectLiteral>(target: EntityTarget<E>): Repository<E> {
    return this.manager().getRepository(target);
  }

  /** One transaction on the tenant's connection; everything `work` does commits or rolls back together. */
  transaction<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.manager().transaction(work);
  }

  private store() {
    const store = currentTenantStore();
    if (!store) {
      throw new Error(
        'TenantUnitOfWork used outside a tenant context: data access belongs to a request (TenantConnectionInterceptor) or to a tenant job (runAsTenantJob).',
      );
    }
    return store;
  }
}
