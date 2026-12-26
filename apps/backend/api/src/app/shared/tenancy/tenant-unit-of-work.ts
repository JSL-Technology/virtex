import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  EntityMetadata,
  EntityTarget,
  ObjectLiteral,
  QueryRunner,
  Repository,
} from 'typeorm';
import type { CompanyUnavailableReason } from '@virtex/shared/types';
import { currentTenantStore, TenantStore } from './tenant-context';
import { forEachTenant, runAsPerson, runAsTenantJob, withPerson, withTenant } from './tenant-job';

/**
 * The data access a service is given (AUDIT-006, ADR-0041).
 *
 * ## What it replaces
 *
 * `tenant-repository.patch.ts` rewrote three members of TypeORM's prototypes at startup —
 * `Repository.prototype.manager`, `DataSource.prototype.transaction` and `createQueryRunner` — so
 * that every repository, transaction and runner in the process found the request's tenant
 * connection behind its back. It worked, and it made the isolation of every tenant depend on the
 * private shape of a library: a release that assigned `manager` differently would not fail, it would
 * stop applying, and every screen would read zero rows.
 *
 * This class is the same routing, owned by this codebase and asked for by name:
 *
 *   - **`manager`, `query`, `transaction`, `getRepository`** — the subset of `DataSource` a service
 *     uses, with the same signatures, resolved on every call: inside a tenant unit of work (a request
 *     pinned by `TenantConnectionInterceptor`, or `run`), on that unit of work's connection; outside
 *     one, on the data source's own default manager. Outside, the application role reads no tenant
 *     row — the policies see no tenant — which is the fail-closed default the database already gives.
 *   - **`tenantManager()` / `organizationId()`** — for code that must not run without a tenant.
 *     They throw instead of falling back.
 *   - **`run`, `within`, `forEachTenant`** — a unit of work of its own for a job, for one company or
 *     for each servable company (`tenant-job.ts`).
 *
 * ## No foreign connections
 *
 * A unit of work holds a connection of ONE pool. It is used only when its manager belongs to this
 * class's data source: a second database, or the test harness's administrator, keeps its own pool
 * and is never handed another pool's connection — the property the patch's `storeOf` enforced.
 *
 * ## No second connection
 *
 * Inside a unit of work every member answers on its connection; nothing here opens another. There
 * is deliberately no `createQueryRunner`: a service that wants a transaction asks for one with
 * `transaction`, which TypeORM runs on the unit of work's runner (a SAVEPOINT when one is open).
 */
@Injectable()
export class TenantUnitOfWork {
  private readonly repositories = new Map<EntityTarget<ObjectLiteral>, Repository<ObjectLiteral>>();

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** The manager of the current unit of work, or the data source's default one outside any. */
  get manager(): EntityManager {
    return this.store()?.manager ?? this.dataSource.manager;
  }

  /**
   * The mapping of every entity. Metadata is configuration, not data: reading it opens no
   * connection and sees no company, so it is the same in and out of a unit of work.
   */
  get entityMetadatas(): readonly EntityMetadata[] {
    return this.dataSource.entityMetadatas;
  }

  /** Metadata of one entity (`DataSource.getMetadata`). */
  getMetadata(target: EntityTarget<ObjectLiteral>): EntityMetadata {
    return this.dataSource.getMetadata(target);
  }

  /**
   * Whether the data source's pool is open (`DataSource.isInitialized`): false once the application
   * has begun to shut down, so a long-running loop stops taking work it could no longer finish.
   */
  get isInitialized(): boolean {
    return this.dataSource.isInitialized;
  }

  /** The database engine behind the data source (`DataSource.options.type`). */
  get databaseType(): DataSource['options']['type'] {
    return this.dataSource.options.type;
  }

  /**
   * Raw SQL on the current unit of work's connection. Same signature as `DataSource.query`.
   * Outside a unit of work it is `DataSource.query` itself: a pooled connection for the statement,
   * with no company set, which row-level security answers with nothing.
   */
  query: DataSource['query'] = ((sql: string, parameters?: unknown[], queryRunner?: QueryRunner) => {
    const store = queryRunner ? undefined : this.store();
    return store ? store.manager.query(sql, parameters) : this.dataSource.query(sql, parameters, queryRunner);
  }) as DataSource['query'];

  /**
   * One transaction on the current unit of work's connection — a SAVEPOINT if one is already open.
   * Same overloads as `DataSource.transaction`, which is what it is outside a unit of work.
   */
  transaction: DataSource['transaction'] = ((...args: unknown[]) => {
    const store = this.store();
    const target: DataSource | EntityManager = store ? store.manager : this.dataSource;
    return (target.transaction as (...a: unknown[]) => Promise<unknown>).apply(target, args);
  }) as DataSource['transaction'];

  /**
   * A repository that resolves its manager on every call, exactly like `manager`. One instance per
   * entity, so it can be held in a field for the life of the service.
   */
  getRepository<E extends ObjectLiteral>(target: EntityTarget<E>): Repository<E> {
    let repository = this.repositories.get(target);
    if (!repository) {
      repository = new TenantRepository(target, this.dataSource.manager) as unknown as Repository<ObjectLiteral>;
      this.repositories.set(target, repository);
    }
    return repository as unknown as Repository<E>;
  }

  /** The company of the current unit of work. Throws outside one, and in a person's unit of work. */
  organizationId(): string {
    return this.requireCompanyStore().organizationId;
  }

  /** The manager of the current company unit of work. Throws outside one, instead of falling back. */
  tenantManager(): EntityManager {
    return this.requireCompanyStore().manager;
  }

  /** Whether code is running inside a COMPANY unit of work of this data source. */
  inTenant(): boolean {
    return Boolean(this.store()?.organizationId);
  }

  /** The person the current unit of work acts for, if it acts for one. */
  personId(): string | undefined {
    return this.store()?.actor?.userId ?? undefined;
  }

  /**
   * `work` in a person's unit of work (`runAsPerson`): their own rows, no company's. `userId` must
   * come from something already verified — a token's signature, a checked credential.
   */
  asPerson<T>(userId: string, work: () => Promise<T>, options?: { ipAddress?: string | null; origin?: string }): Promise<T> {
    return runAsPerson(this.dataSource, userId, work, options);
  }

  /** `work` in the current unit of work if it acts for `userId`, otherwise in a person's own (`withPerson`). */
  withinPerson<T>(userId: string, work: () => Promise<T>): Promise<T> {
    return withPerson(this.dataSource, userId, work);
  }

  /** `work` in a unit of work of its own for `organizationId` (`runAsTenantJob`). */
  run<T>(organizationId: string, work: () => Promise<T>): Promise<T> {
    return runAsTenantJob(this.dataSource, organizationId, work);
  }

  /** `work` in the current unit of work if there is one, otherwise in one of its own (`withTenant`). */
  within<T>(organizationId: string, work: () => Promise<T>): Promise<T> {
    return withTenant(this.dataSource, organizationId, work);
  }

  /** `work` once per servable company, each in a unit of work of its own (`forEachTenant`). */
  forEachTenant(
    work: (organizationId: string) => Promise<void>,
    only?: readonly string[],
    onError?: (organizationId: string, error: unknown) => void,
    onSkip?: (skipped: ReadonlyArray<{ organizationId: string; reason: CompanyUnavailableReason }>) => void,
    options: { concurrency?: number } = {},
  ): Promise<void> {
    return forEachTenant(this.dataSource, work, only, onError, onSkip, options);
  }

  private store(): TenantStore | undefined {
    return storeFor(this.dataSource);
  }

  private requireCompanyStore(): TenantStore & { organizationId: string } {
    const store = this.store();
    if (!store?.organizationId) {
      throw new Error(
        store
          ? 'A person\'s unit of work acts for no company: this needs one (a request with a company, or TenantUnitOfWork.run).'
          : 'No tenant unit of work: this runs in a request (TenantConnectionInterceptor) or a tenant job (TenantUnitOfWork.run).',
      );
    }
    return store as TenantStore & { organizationId: string };
  }
}

/** The current unit of work, if its connection belongs to `dataSource`. */
export function storeFor(dataSource: DataSource): TenantStore | undefined {
  const store = currentTenantStore();
  if (!store || store.manager.connection !== dataSource) return undefined;
  // Work that outlived its request: its connection is being returned to the pool. A transaction it
  // already opened may finish within the grace period; anything else would run between the RESET
  // and the release, with no company stamped, or on a released runner. Refused, loudly, instead.
  if (store.ended && !store.manager.queryRunner?.isTransactionActive) throw new UnitOfWorkEndedError(store.organizationId);
  return store;
}

/** Work reached for a unit of work that is already over (`TenantStore.ended`). */
export class UnitOfWorkEndedError extends Error {
  constructor(organizationId: string | null) {
    super(
      `The unit of work of ${organizationId ? `company ${organizationId}` : 'a person'} is over and its ` +
        'connection is going back to the pool: work started without being awaited cannot use it. ' +
        'Await it inside the request, or give it a unit of work of its own (TenantUnitOfWork.run).',
    );
    this.name = 'UnitOfWorkEndedError';
  }
}

/**
 * A `Repository` whose manager is the current unit of work's (ADR-0041).
 *
 * Built with the data source's DEFAULT manager, it answers `manager` on every read: the unit of
 * work's manager when one of the same data source is open, the default one otherwise. Built with a
 * manager that owns a connection — `manager.withRepository(repo)` inside a transaction, which
 * constructs `new repo.constructor(target, transactionManager)` — it keeps that manager, so a write
 * through it stays in the transaction and rolls back with it (AUDIT-001).
 *
 * Only TypeORM's public API is used: the constructor's documented arguments, and an own accessor on
 * the instance, which takes precedence over the field the base constructor assigned. No library
 * prototype is touched.
 */
export class TenantRepository<E extends ObjectLiteral> extends Repository<E> {
  constructor(target: EntityTarget<E>, manager: EntityManager, queryRunner?: QueryRunner) {
    super(target, manager, queryRunner);
    if (manager.queryRunner || queryRunner) return;
    const fallback = manager;
    Object.defineProperty(this, 'manager', {
      configurable: true,
      // Non-enumerable, so `withRepository`'s spread of own properties never copies it.
      enumerable: false,
      get: () => storeFor(fallback.connection)?.manager ?? fallback,
    });
  }
}

/** The injection token of an entity's `TenantRepository`. */
export function tenantRepositoryToken(entity: EntityTarget<ObjectLiteral>): string {
  const name = typeof entity === 'function' ? entity.name : typeof entity === 'string' ? entity : (entity as { name?: string }).name;
  return `TenantRepository<${name}>`;
}

/** Injects an entity's `TenantRepository`: the explicit replacement for `@InjectRepository`. */
export const InjectTenantRepository = (entity: EntityTarget<ObjectLiteral>): ParameterDecorator & PropertyDecorator =>
  Inject(tenantRepositoryToken(entity));

/**
 * What a function needs to reach the database: the members of `DataSource` it uses.
 *
 * Helpers used to take a `DataSource`, which routed to the tenant only through the old prototype patch. They take this, and a
 * service passes its `TenantUnitOfWork`. A `DataSource` still satisfies it, which is what a
 * migration or a verifier passes; in application code `verify:data-access` refuses that.
 */
export interface DataAccess {
  readonly manager: EntityManager;
  query: DataSource['query'];
  transaction: DataSource['transaction'];
  getRepository: DataSource['getRepository'];
}
