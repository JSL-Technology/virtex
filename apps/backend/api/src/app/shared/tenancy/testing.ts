import type { DataSource, EntityManager } from 'typeorm';
import { READ_BACK_UNIT_OF_WORK_SQL } from './tenant-connection';
import { TenantUnitOfWork } from './tenant-unit-of-work';

/** What a unit test hands the data source double: the members of a manager its subject reads. */
export type TestManager = Partial<Record<keyof EntityManager, unknown>>;

type TestDataSource = DataSource & {
  /** The SQL each unit of work's own connection ran, trimmed: its stamp, its reset, the read-back. */
  tenantQueries: string[];
  /** The same statements, with the parameters each was given: the stamp's say whom it acted for. */
  tenantCalls: Array<[string, unknown[] | undefined]>;
  /** Why each connection the cleanup refused to pool was refused: none when every unit of work came back clean. */
  discarded: Error[];
  managerQueries: Array<[string, unknown[]]>;
};

/**
 * For unit tests of code that opens its own tenant connection (`runAsTenantJob`): a DataSource whose
 * runner accepts the tenant setting and records it, without a database.
 *
 * `manager` is what the subject reads and writes through — outside a unit of work, inside one (the
 * runner's), and inside a transaction, which runs `work` on it. Without one, reads find nothing — no
 * company either, and a subject acting for one then reports it missing: a test whose subject reads
 * its company gives it one (`findOneOverCompanies(testCompany(id))`, `organizations/contracts/testing`). `lifecycle` is what `isInitialized` answers: a test
 * of a shutdown flips it while its subject runs.
 */
export function fakeTenantDataSource(manager: TestManager = {}, lifecycle: { initialized: boolean } = { initialized: true }): TestDataSource {
  const tenantQueries: string[] = [];
  const tenantCalls: Array<[string, unknown[] | undefined]> = [];
  const discarded: Error[] = [];
  const managerQueries: Array<[string, unknown[]]> = [];
  const runner = {
    connect: async () => undefined,
    query: async (sql: string, parameters?: unknown[]) => {
      tenantQueries.push(sql.trim());
      tenantCalls.push([sql.trim(), parameters]);
      // The read-back after RESET finds every setting empty, as a real connection would.
      return sql.trim() === READ_BACK_UNIT_OF_WORK_SQL ? [{}] : [];
    },
    release: async () => undefined,
    // What TypeORM's runner does with a connection the cleanup could not verify: pg-pool destroys it.
    releasePostgresConnection: async (error: Error) => void discarded.push(error),
  };
  const defaults: TestManager = {
    findOne: async () => null,
    find: async () => [],
    query: async (sql: string, params: unknown[] = []) => {
      managerQueries.push([sql.trim(), params]);
      return [];
    },
  };
  const subject: TestManager = { ...defaults, ...manager };
  // `DataSource.transaction` and `EntityManager.transaction` take the work last, after an optional
  // isolation level; both run it on this manager, as a transaction of the real one would.
  subject.transaction ??= async (...args: unknown[]) => (args[args.length - 1] as (m: unknown) => unknown)(subject);
  return {
    tenantQueries,
    tenantCalls,
    discarded,
    managerQueries,
    get isInitialized() {
      return lifecycle.initialized;
    },
    manager: subject,
    query: (sql: string, params?: unknown[]) => (subject.query as (s: string, p?: unknown[]) => Promise<unknown>)(sql, params),
    transaction: subject.transaction,
    createQueryRunner: () => runner,
    createEntityManager: () => subject,
  } as unknown as TestDataSource;
}

/**
 * The application's own `TenantUnitOfWork`, over `manager` instead of a database: `run`, `within`,
 * `transaction` and `query` are the real ones, and they reach the subject's reads and writes
 * through `manager`. A unit test gives its service this instead of an object shaped like a unit of
 * work, which stopped matching the moment the service called a member the shape lacked
 * (`this.db.run is not a function`).
 */
export function unitOfWorkOver(manager: TestManager = {}): TenantUnitOfWork {
  return new TenantUnitOfWork(fakeTenantDataSource(manager));
}
