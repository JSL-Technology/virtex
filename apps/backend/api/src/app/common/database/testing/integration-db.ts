import { DataSource } from 'typeorm';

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

/**
 * Opening the data source builds the metadata of every entity of the application. On a machine busy
 * with the other suites that alone passes jest's five seconds, and the suite failed in a hook without
 * having tested anything. A suite that needs longer still says so itself.
 */
jest.setTimeout(60_000);

/** A connection to the migrated test database, with every entity of the application loaded. */
export async function openTestDataSource(): Promise<DataSource> {
  const dataSource = new DataSource({
    type: 'postgres',
    host: process.env['DB_HOST'],
    port: Number(process.env['DB_PORT'] ?? 5432),
    username: process.env['DB_USERNAME'],
    password: process.env['DB_PASSWORD'] || undefined,
    database: process.env['DB_NAME'],
    synchronize: false,
    logging: false,
    entities: [`${__dirname}/../../../**/*.entity.{js,ts}`],
  });
  return dataSource.initialize();
}

export async function newId(dataSource: DataSource): Promise<string> {
  return (await dataSource.query<{ id: string }[]>(`SELECT gen_random_uuid() AS id`))[0].id;
}

/**
 * A fresh company; delete it in `afterAll` with {@link dropTestOrganization}.
 *
 * On its own it is a customer of its own, in a tenant of its own. With `inTenantOf`, it is created in
 * that company's tenant, under the same customer — a company of its group, as a subsidiary is.
 */
export async function createTestOrganization(
  dataSource: DataSource,
  label: string,
  options: { inTenantOf?: string } = {},
): Promise<string> {
  const id = await newId(dataSource);
  const name = `${label} ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  if (options.inTenantOf) {
    await dataSource.query(
      `INSERT INTO organizations (id, legal_name, timezone, tenant_id)
       SELECT $1, $2, 'America/Santo_Domingo', "tenant_id" FROM organizations WHERE id = $3`,
      [id, name, options.inTenantOf],
    );
  } else {
    await dataSource.query(`INSERT INTO organizations (id, legal_name, timezone) VALUES ($1, $2, 'America/Santo_Domingo')`, [id, name]);
  }
  return id;
}

/**
 * A person who works for the company. Taking «any member there is» instead makes a suite depend on
 * what the ones before it left in the database, and fail on a freshly migrated one. Delete them with
 * {@link deleteTestPeople} before the company.
 */
export async function createTestMember(dataSource: DataSource, organizationId: string): Promise<string> {
  const id = await newId(dataSource);
  await dataSource.query(`INSERT INTO users (id, email, "firstName", "lastName") VALUES ($1, $2, 'QA', 'Miembro')`, [id, `qa-${id}@example.test`]);
  await dataSource.query(`INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)`, [id, organizationId]);
  return id;
}

/** Removes people a suite created, with what is theirs. */
export async function deleteTestPeople(dataSource: DataSource | undefined, ...ids: Array<string | undefined>): Promise<void> {
  const created = ids.filter((id): id is string => Boolean(id));
  if (!dataSource?.isInitialized || created.length === 0) return;
  await dataSource.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [created]);
}

/**
 * Removes the tenant and, by cascade, everything the suite created for it — and CLOSES the data source.
 * Call it once, last, in `afterAll`; a suite with several tenants deletes the others first.
 */
export async function dropTestOrganization(dataSource: DataSource | undefined, id: string | undefined): Promise<void> {
  if (!dataSource?.isInitialized) return;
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
  if (!dataSource?.isInitialized || created.length === 0) return;
  await purgeFiscalRecords(
    dataSource,
    created.map((id) => [`DELETE FROM organizations WHERE id = $1`, [id]]),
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
    await manager.query(`SET LOCAL virtex.fiscal_retention_reason = 'Automated test cleanup'`);
    for (const [sql, params] of statements) await manager.query(sql, params);
  });
}


/**
 * The settings row signup writes, with the currency the company keeps its books in. A company
 * without it is one provisioning never reached, which the services refuse to state anything for
 * (`organizationBaseCurrency`); a suite that only creates the organization adds this. Leaves an
 * existing row as it is.
 */
export async function stateTestBooksCurrency(dataSource: DataSource, organizationId: string, currency = 'USD'): Promise<void> {
  await dataSource.query(
    `INSERT INTO "organization_settings" ("organization_id", "base_currency") VALUES ($1, $2) ON CONFLICT ("organization_id") DO NOTHING`,
    [organizationId, currency],
  );
}
