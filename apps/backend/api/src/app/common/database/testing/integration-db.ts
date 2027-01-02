import { DataSource, DataSourceOptions, EntityManager } from 'typeorm';
import type { LanguageCode } from '@virtex/shared/types';
import type { TaxpayerKindValue } from '../../../markets';
import type { TenantUnitOfWork } from '../../../shared/tenancy/tenant-unit-of-work';
import { marketTimeZone } from '../../../shared/fiscal-clock';
import { marketBooksLanguage } from '../../../shared/market-defaults';
import { testRecordEraser } from './test-record-eraser';

/**
 * What every database-backed suite needs, in one place.
 *
 * Each integration spec used to inline the same DataSource options, the same `DB_AVAILABLE` guard
 * and the same tenant insert. A domain's lifecycle tests now live next to the domain — so the
 * module-boundary check sees each spec reach only its own module — and share this instead.
 */
export const DB_AVAILABLE = Boolean(process.env['DB_HOST'] && process.env['DB_NAME']);

/** `describe` when a database is configured, `describe.skip` otherwise (see jest.global-setup). */
export const describeWithDb: jest.Describe = DB_AVAILABLE ? describe : describe.skip;

/** The role the application runs as in production: no BYPASSRLS, no ownership, subject to FORCE RLS. */
export const APPLICATION_ROLE = 'virtex_app';

export interface TestDataSourceOptions {
  /**
   * Run every connection as this role (`SET ROLE` at connection start), so row-level security
   * applies exactly as it does to the application. Without it the suite runs as the administrator
   * that migrated the database — and an administrator bypasses RLS, so a suite that passes that way
   * proves nothing about isolation (AUDIT-005).
   *
   * The administrator's login is kept on purpose: it needs no second password in CI, and fixtures
   * that must cross tenants (creating the organizations themselves) use a separate administrator
   * data source, never this one.
   */
  asRole?: string;
  /** Pool size; the default of TypeORM otherwise. Small pools make saturation reproducible. */
  poolSize?: number;
  /** pg-pool `connectionTimeoutMillis`: how long a request for a connection may wait. */
  acquireTimeoutMs?: number;
  /** Entity subscribers, registered on the connection the way the application registers them. */
  subscribers?: DataSourceOptions['subscribers'];
}

/** A connection to the migrated test database, with every entity of the application loaded. */
export async function openTestDataSource(options: TestDataSourceOptions = {}): Promise<DataSource> {
  // It acts as the role asked for from its first statement.
  const extra: Record<string, unknown> = {};
  if (options.asRole !== undefined) extra['options'] = roleStartupOption(options.asRole);
  if (options.poolSize) extra['max'] = options.poolSize;
  if (options.acquireTimeoutMs) extra['connectionTimeoutMillis'] = options.acquireTimeoutMs;
  const dataSource = new DataSource({
    extra,
    type: 'postgres',
    host: process.env['DB_HOST'],
    port: Number(process.env['DB_PORT'] ?? 5432),
    username: process.env['DB_USERNAME'],
    password: process.env['DB_PASSWORD'] || undefined,
    database: process.env['DB_NAME'],
    synchronize: false,
    logging: false,
    entities: [`${__dirname}/../../../**/*.entity.{js,ts}`],
    subscribers: options.subscribers ?? [],
  });
  await dataSource.initialize();
  if (options.asRole) {
    const [{ role, bypass }] = await dataSource.query<{ role: string; bypass: boolean }[]>(
      `SELECT current_user AS role, rolbypassrls AS bypass FROM pg_roles WHERE rolname = current_user`,
    );
    if (role !== options.asRole || bypass) {
      await dataSource.destroy();
      throw new Error(`Test data source runs as ${role} (bypassrls=${bypass}), not as ${options.asRole}`);
    }
  }
  return dataSource;
}

/** The libpq `options` that make a connection act as `role` from its first statement: a plain role name. */
function roleStartupOption(role: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(role)) throw new Error(`Not a role name: ${role}`);
  return `-c role=${role}`;
}

/**
 * Whatever runs a statement: a data source, or the manager or query runner of a transaction a test
 * holds open — a company created inside it is seen by that transaction alone, and goes with it.
 */
export interface SqlRunner {
  query(sql: string, parameters?: unknown[]): Promise<unknown>;
}

export async function newId(dataSource: SqlRunner): Promise<string> {
  return ((await dataSource.query(`SELECT gen_random_uuid() AS id`)) as Array<{ id: string }>)[0].id;
}

/**
 * A fresh company: the one way a suite creates one (F-31), so that every company has what the
 * schema requires of it and a suite cannot forget a fact the product added since. Delete each one
 * the suite created with {@link deleteTestOrganizations} before the data source closes; the run
 * fails if any is left (`jest.global-teardown.cts`).
 *
 * On its own it is a customer of its own, in a tenant of its own. With `inTenantOf`, it is created in
 * that company's tenant, under the same customer — a company of its group, as a subsidiary is.
 */
export async function createTestOrganization(
  dataSource: SqlRunner,
  label: string,
  options: {
    inTenantOf?: string;
    country?: string;
    /** Its identifier: one drawn for the suite (`common/database/testing/test-taxpayer.ts`), never a fixed one. */
    taxId?: string;
    /**
     * Whether it is a juridical or a natural person. A company with an identifier states it
     * (`CK_organizations_taxpayer_kind`); this fixture is a company — a juridical person — unless
     * the suite says otherwise.
     */
    taxpayerKind?: TaxpayerKindValue;
    /** The language its books are kept in, for a suite whose subject depends on it; by default its market's. */
    booksLanguage?: LanguageCode;
    /** A zone of its own, for a suite about the company's clock; by default its market's. */
    timezone?: string;
    /**
     * `YYYY-MM-DD`: the day its books opened, for a suite about the months a company owes; by
     * default today in its zone, as PostgreSQL sets it (`virtex_organizations_calendar_facts`).
     */
    booksOpenedOn?: string;
    /** Where it is registered and what it does, for a suite whose documents print them as the issuer. */
    address?: string;
    industry?: string;
    /** Its city, and what its market's regime asks of it (the SII's `giro` and activity code), for a suite whose documents print them. */
    city?: string;
    fiscalProfile?: Record<string, string>;
  } = {},
): Promise<string> {
  const id = await newId(dataSource);
  const name = `${label} ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  // Every company is in a market the catalogue registers (`CompanyCountryIsOneFact1790203700000`):
  // the Dominican Republic unless the suite names another, on that market's clock and keeping its
  // books in that market's language (`BooksLanguageIsOneFact1790203750000`). A suite placing one in
  // a market nobody describes states both.
  const country = (options.country ?? 'DO').toUpperCase();
  const timezone = options.timezone ?? marketTimeZone(country);
  if (options.inTenantOf) {
    const [group] = (await dataSource.query(`SELECT id FROM organizations WHERE id = $1`, [options.inTenantOf])) as Array<{ id: string }>;
    if (!group) throw new Error(`createTestOrganization: no company ${options.inTenantOf} to place «${label}» in the tenant of`);
  }
  // With no tenant named, `tenant_id` is NULL and `control_plane.place_new_legal_entity` gives the
  // company a tenant of its own, under a customer of its own.
  // The opening day only when the suite names one: by default it is PostgreSQL's to set, and a
  // migration's suite creates companies on a schema older than the column.
  const columns: Record<string, unknown> = {
    id,
    legal_name: name,
    country,
    timezone,
    tax_id: options.taxId ?? null,
    // Only with an identifier or when the suite names it: a migration's suite creates companies on
    // schemas older than the constraint, and a company without an identifier need not state it.
    ...(options.taxId === undefined && options.taxpayerKind === undefined
      ? {}
      : { taxpayer_kind: options.taxpayerKind ?? 'company' }),
    books_language: options.booksLanguage ?? marketBooksLanguage(country),
    address: options.address ?? null,
    industry: options.industry ?? null,
    // Only when the suite names them, for the same reason as the opening day.
    ...(options.city === undefined ? {} : { city: options.city }),
    ...(options.fiscalProfile === undefined ? {} : { fiscal_profile: JSON.stringify(options.fiscalProfile) }),
    ...(options.booksOpenedOn === undefined ? {} : { books_opened_on: options.booksOpenedOn }),
  };
  const names = Object.keys(columns);
  await dataSource.query(
    `INSERT INTO organizations (${names.join(', ')}, tenant_id)
     VALUES (${names.map((_, index) => `$${index + 1}`).join(', ')}, (SELECT "tenant_id" FROM organizations WHERE id = $${names.length + 1}))`,
    [...Object.values(columns), options.inTenantOf ?? null],
  );
  return id;
}

/**
 * Removes the tenant and, by cascade, everything the suite created for it — and CLOSES the data source.
 * Call it once, last, in `afterAll`; a suite with several tenants deletes the others first.
 */
export async function dropTestOrganization(dataSource: DataSource | undefined, id: string | undefined): Promise<void> {
  if (!dataSource?.isInitialized) return refuseToLeaveBehind(id ? [id] : []);
  if (id) await deleteTestOrganizations(dataSource, id);
  await dataSource.destroy();
}

/**
 * Removes companies a suite created, fiscal records included.
 *
 * The database refuses to delete a company whose records are still to be kept
 * (`TenantFiscalRetentionByDefault1790133500000`) unless the exception and its reason are declared,
 * and a suite that issued a document has some. Outside a transaction of the suite's own, use this
 * rather than a bare `DELETE FROM organizations`.
 */
export async function deleteTestOrganizations(dataSource: DataSource | undefined, ...ids: Array<string | undefined>): Promise<void> {
  const created = ids.filter((id): id is string => Boolean(id));
  if (created.length === 0) return;
  if (!dataSource?.isInitialized) return refuseToLeaveBehind(created);
  // With each company its test people, once no company is left to them (F-43b): the company alone
  // left every one of them behind, a thousand accounts in virtex_test.
  await testRecordEraser()(dataSource, TEST_CLEANUP, { companies: created });
}

/**
 * People a suite created outside any company it deletes: an invitee who never joined, a person
 * whose membership a test ended. Test accounts only (`%@example.test`); anyone else is refused.
 */
export async function deleteTestPeople(dataSource: DataSource | undefined, ...ids: Array<string | undefined>): Promise<void> {
  const created = ids.filter((id): id is string => Boolean(id));
  if (created.length === 0) return;
  if (!dataSource?.isInitialized) {
    throw new Error(
      `The data source is closed, so ${created.length} person(s) (${created.join(', ')}) would be left behind: ` +
        'delete them first (deleteTestPeople), then close it once.',
    );
  }
  await testRecordEraser()(dataSource, TEST_CLEANUP, { people: created });
}

const TEST_CLEANUP = 'Automated test cleanup';

/**
 * A company to delete and no open data source to delete it with: it would stay in the database.
 *
 * Both used to return in silence here (F-31). A suite that called `dropTestOrganization` once per
 * company closed the data source on the first call, and every later company stayed behind, run
 * after run, with nothing failing. With no company to delete, there is nothing to say: the suite's
 * setup failed before it created one.
 */
function refuseToLeaveBehind(ids: string[]): void {
  if (ids.length === 0) return;
  throw new Error(
    `The data source is closed, so ${ids.length} compan${ids.length === 1 ? 'y' : 'ies'} (${ids.join(', ')}) would be left behind: ` +
      'delete every company first (deleteTestOrganizations), then close it once.',
  );
}

/**
 * Runs a test's cleanup of fiscal records inside the declared exception of the retention guard
 * (`FiscalRecordRetention1790080000000`): issued documents cannot otherwise be deleted for ten years,
 * nor can the company they belong to (`TenantFiscalRetentionByDefault1790133500000`).
 */
export async function purgeFiscalRecords(dataSource: DataSource, statements: Array<[string, unknown[]]>): Promise<void> {
  await dataSource.transaction(async (manager) => {
    await manager.query(`SET LOCAL virtex.fiscal_retention_override = 'on'`);
    await manager.query(`SELECT set_config('virtex.fiscal_retention_reason', $1, true)`, [TEST_CLEANUP]);
    for (const [sql, params] of statements) await manager.query(sql, params);
  });
}

/**
 * The two connections a suite that runs as the application needs (AUDIT-005).
 *
 *  - `admin`: the administrator that migrated the database. Only for fixtures that are not the
 *    code under test — creating the companies themselves, cleaning up — and for reading back what
 *    happened across tenants. RLS does not apply to it, so nothing proven through it is about
 *    isolation.
 *  - `app`: the application role, RLS on. The code under test is built on it and runs inside
 *    `asTenant(organizationId, work)` — the same unit of work a job gets in production
 *    (`runAsTenantJob`): one stamped connection, every repository routed to it.
 *
 * A suite migrated to this harness is what `verify:app-role-suites` counts as running as the
 * application; the rest are on its list of exceptions, which can only shrink.
 */
export interface AppRoleHarness {
  admin: DataSource;
  app: DataSource;
  /**
   * The application's data access on `app` (ADR-0041): what a service under test is given where
   * production injects `TenantUnitOfWork`. Inside `asTenant` it answers on that unit of work's
   * connection; outside, on `app`'s pool with no tenant.
   */
  uow: TenantUnitOfWork;
  /**
   * Runs `work` in the company's unit of work. It gets that unit of work's manager, for code that
   * takes one explicitly (contracts, provisioners); a service built on `app` finds it on its own.
   */
  asTenant<T>(organizationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T>;
  /**
   * Runs `work` as a request does: the company AND the signed-in person (`app.current_user_id`),
   * stamped the way `TenantConnectionInterceptor` stamps them. What a person-scoped policy needs
   * (AUDIT-008): in `asTenant` there is no person, as in a job.
   */
  asRequest<T>(organizationId: string, userId: string, work: (manager: EntityManager) => Promise<T>): Promise<T>;
  /**
   * Runs `work` as a person with no company in play (`runAsPerson`): their own rows, no company's.
   */
  asPerson<T>(userId: string, work: (manager: EntityManager) => Promise<T>): Promise<T>;
  /**
   * The manager of the unit of work `asTenant` has open — for helpers called from inside one. It
   * throws outside: there the application has no company, and RLS would show it nothing.
   */
  manager(): EntityManager;
  close(): Promise<void>;
}

export async function openAppRoleHarness(
  options: Omit<TestDataSourceOptions, 'asRole'> = {},
): Promise<AppRoleHarness> {
  const dataSourceOptions = options;
  const { runAsTenantJob, runAsPerson } = await import('../../../shared/tenancy/tenant-job');
  const { currentTenantStore, runInTenantContext } = await import('../../../shared/tenancy/tenant-context');
  const { openTenantConnection, returnTenantConnection } = await import('../../../shared/tenancy/tenant-connection');
  const admin = await openTestDataSource();
  const app = await openTestDataSource({ ...dataSourceOptions, asRole: APPLICATION_ROLE });
  const { TenantUnitOfWork: UnitOfWork } = await import('../../../shared/tenancy/tenant-unit-of-work');
  return {
    admin,
    app,
    uow: new UnitOfWork(app),
    asTenant: (organizationId, work) =>
      runAsTenantJob(app, organizationId, () => {
        const store = currentTenantStore();
        if (!store) throw new Error('asTenant: no unit of work was opened');
        return work(store.manager);
      }),
    asRequest: async (organizationId, userId, work) => {
      const { runner, store } = await openTenantConnection(app, organizationId, {
        kind: 'request',
        actor: { userId, ipAddress: null },
        origin: 'request (suite)',
      });
      try {
        return await runInTenantContext(store, () => work(store.manager));
      } finally {
        await returnTenantConnection(runner, { organizationId, graceMs: 0 });
      }
    },
    asPerson: (userId, work) =>
      runAsPerson(app, userId, () => {
        const store = currentTenantStore();
        if (!store) throw new Error('asPerson: no unit of work was opened');
        return work(store.manager);
      }),
    manager: () => {
      const store = currentTenantStore();
      if (!store || store.manager.connection !== app) throw new Error('db.manager(): call it inside db.asTenant(...)');
      return store.manager;
    },
    // Both pools, in any order, any number of times: a suite whose afterAll forgets one leaves a
    // socket open and its worker has to be killed.
    close: async () => {
      for (const ds of [app, admin]) if (ds.isInitialized) await ds.destroy();
    },
  };
}
