import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager, In } from 'typeorm';
import { FinancialAuditSubscriber } from './financial-audit.subscriber';
import { auditDeclarationOf } from './audited.decorator';
import { openTenantConnection, returnTenantConnection } from '../shared/tenancy/tenant-connection';
import { runInTenantContext } from '../shared/tenancy/tenant-context';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/** The customers' table, addressed by name (TypeORM resolves a table name to its entity). */
const CUSTOMERS = 'customers';

interface RowChange {
  organization_id: string | null;
  actor_user_id: string | null;
  impersonator_user_id: string | null;
  api_key_id: string | null;
  origin: string;
  database_role: string;
  session_role: string;
  table_name: string;
  entity_id: string;
  row_key: Record<string, unknown>;
  operation: string;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
}

/**
 * The database records every change to an audited table, whatever wrote it (AUDIT-010,
 * `RowChangeAudit1790200300000`, ADR-0044).
 *
 * The subscriber that wrote the trail saw only `save`, `insert` and `remove`: an update by criteria,
 * a delete by criteria or SQL written by hand changed a document and left nothing. What is under test
 * is PostgreSQL's — the triggers, the function, the grants and the policies — so it runs against the
 * migrated database, as the application role where the application is the subject. The subscriber is
 * registered as the application registers it: this suite is also the comparison the audit asked for
 * before the subscriber can go (every row it writes has its row here, and here has the rows it misses).
 */
describeWithDb('the row-change audit in PostgreSQL', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let companyA: string;
  let companyB: string;
  const person = randomUUID();
  const impersonator = randomUUID();

  /** What the trail holds for one record, read past the policies. */
  const changes = async (table: string, entityId: string, operation?: string): Promise<RowChange[]> =>
    db.admin.query(
      `SELECT organization_id, actor_user_id, impersonator_user_id, api_key_id, origin, database_role, session_role, table_name,
              entity_id, row_key, operation, old_values, new_values
         FROM audit.row_changes
        WHERE table_name = $1 AND entity_id = $2 AND ($3::text IS NULL OR operation = $3)
        ORDER BY id`,
      [table, entityId, operation ?? null],
    );

  /** A request's unit of work: the company, the person, who impersonates them and the route. */
  async function asRequest<T>(
    organizationId: string,
    work: (manager: EntityManager) => Promise<T>,
    options: { origin?: string; impersonatorId?: string; apiKeyId?: string } = {},
  ): Promise<T> {
    const { runner, store } = await openTenantConnection(db.app, organizationId, {
      kind: 'request',
      actor: { userId: person, ipAddress: null, apiKeyId: options.apiKeyId ?? null },
      impersonatorId: options.impersonatorId ?? null,
      origin: options.origin ?? 'request PATCH /customers/:id',
    });
    try {
      return await runInTenantContext(store, () => work(store.manager));
    } finally {
      await returnTenantConnection(runner, { organizationId, graceMs: 0 });
    }
  }

  /** Customers created as a fixture, by the administrator. */
  async function seedCustomers(organizationId: string, count: number): Promise<string[]> {
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const id = randomUUID();
      await db.admin.query(`INSERT INTO customers (id, organization_id, "companyName") VALUES ($1, $2, $3)`, [
        id,
        organizationId,
        `Cliente auditado ${i + 1}`,
      ]);
      ids.push(id);
    }
    return ids;
  }

  beforeAll(async () => {
    db = await openAppRoleHarness({ subscribers: [FinancialAuditSubscriber] });
    companyA = await createTestOrganization(db.admin, 'Auditoría por filas A');
    companyB = await createTestOrganization(db.admin, 'Auditoría por filas B');
  });

  afterAll(async () => {
    if (companyA) await db.admin.query(`DELETE FROM organizations WHERE id = $1`, [companyA]);
    await dropTestOrganization(db?.admin, companyB);
    await db?.close();
  });

  /**
   * The declaration on the entity and the trigger on the table are one decision: an entity declared
   * `@Audited()` later needs a migration that gives its table the triggers, and an entity that stops
   * being audited needs one that takes them away.
   */
  it('captures every table whose entity is @Audited(), and no other', async () => {
    const metadata = new DataSource({ type: 'postgres', entities: [path.join(__dirname, '..', '**', '*.entity.{js,ts}')] });
    await (metadata as unknown as { buildMetadatas(): Promise<void> }).buildMetadatas();
    const audited = [
      ...new Set(
        metadata.entityMetadatas
          .filter((m) => typeof m.target === 'function' && m.tableType !== 'view' && auditDeclarationOf(m.target)?.audited)
          .map((m) => m.tableName),
      ),
    ].sort();
    expect(audited.length).toBeGreaterThanOrEqual(70);

    const withTrigger = async (trigger: string): Promise<string[]> =>
      (
        await db.admin.query(
          `SELECT c.relname AS "table"
             FROM pg_trigger t
             JOIN pg_class c ON c.oid = t.tgrelid
             JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE t.tgname = $1 AND t.tgenabled <> 'D' AND n.nspname = 'public'
            ORDER BY 1`,
          [trigger],
        )
      ).map((row: { table: string }) => row.table);
    expect(await withTrigger('audit_row_change')).toEqual(audited);
    expect(await withTrigger('audit_row_truncate')).toEqual(audited);
  });

  /** The acceptance of AUDIT-010, in its own words: an UPDATE in direct SQL on invoices has an author. */
  it('records who changed an invoice with SQL written by hand', async () => {
    const [customer] = await seedCustomers(companyA, 1);
    const invoice = randomUUID();
    await db.admin.query(
      `INSERT INTO invoices (id, organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate",
                             subtotal, tax, total, balance, total_in_base_currency, version, customer_id, currency_code)
       VALUES ($1, $2, $3, 'Cliente', '2026-01-10', '2026-02-10', 100, 0, 100, 100, 100, 1, $4, 'DOP')`,
      [invoice, companyA, `F-${invoice.slice(0, 8)}`, customer],
    );

    await asRequest(
      companyA,
      (manager) => manager.query(`UPDATE invoices SET notes = 'Corregida a mano' WHERE id = $1`, [invoice]),
      { origin: 'request PATCH /invoices/:id', impersonatorId: impersonator },
    );

    const updates = await changes('invoices', invoice, 'UPDATE');
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      organization_id: companyA,
      actor_user_id: person,
      impersonator_user_id: impersonator,
      origin: 'request PATCH /invoices/:id',
      database_role: 'virtex_app',
      row_key: { id: invoice },
      old_values: { notes: null },
      new_values: { notes: 'Corregida a mano' },
    });
    // Only what changed.
    expect(Object.keys(updates[0].new_values ?? {})).toEqual(['notes']);
  });

  it('records each row of an update by criteria, which the subscriber never saw', async () => {
    const ids = await seedCustomers(companyA, 3);
    // By table name: what is under test is the capture of a table, not the customers module.
    await asRequest(companyA, (manager) => manager.update(CUSTOMERS, { id: In(ids) }, { industry: 'Comercio' }));

    for (const id of ids) {
      const updates = await changes('customers', id, 'UPDATE');
      expect(updates).toHaveLength(1);
      expect(updates[0]).toMatchObject({
        organization_id: companyA,
        actor_user_id: person,
        old_values: { industry: null },
        new_values: { industry: 'Comercio' },
      });
    }
    const [{ count }] = await db.admin.query(
      `SELECT count(*)::int AS count FROM audit_logs WHERE entity = 'customers' AND entity_id = ANY($1) AND "actionType" = 'UPDATE'`,
      [ids],
    );
    expect(count).toBe(0);
  });

  it('records a delete by criteria with the whole row it deleted', async () => {
    const ids = await seedCustomers(companyA, 2);
    await asRequest(companyA, (manager) => manager.delete(CUSTOMERS, { id: In(ids) }), { origin: 'request DELETE /customers' });

    for (const [i, id] of ids.entries()) {
      const deletes = await changes('customers', id, 'DELETE');
      expect(deletes).toHaveLength(1);
      expect(deletes[0]).toMatchObject({
        organization_id: companyA,
        actor_user_id: person,
        origin: 'request DELETE /customers',
        new_values: null,
        old_values: { id, organization_id: companyA, companyName: `Cliente auditado ${i + 1}` },
      });
    }
  });

  it('has a row for every row the subscriber writes, with the values it wrote', async () => {
    const id = await asRequest(companyA, async (manager) => {
      // `create` makes an instance of the entity, so `save` and `remove` know its table.
      const created = manager.create(CUSTOMERS, { organizationId: companyA, companyName: 'Comparada' }) as Record<string, unknown>;
      const saved = (await manager.save(created)) as Record<string, unknown>;
      saved['industry'] = 'Servicios';
      await manager.save(saved);
      const kept = saved['id'] as string;
      await manager.remove(saved);
      return kept;
    });

    const subscriber: Array<{ action: string }> = await db.admin.query(
      `SELECT "actionType" AS action FROM audit_logs WHERE entity = 'customers' AND entity_id = $1 ORDER BY created_at, id`,
      [id],
    );
    expect(subscriber.map((row) => row.action)).toEqual(['CREATE', 'UPDATE', 'DELETE']);

    const triggers = await changes('customers', id);
    expect(triggers.map((row) => row.operation)).toEqual(['INSERT', 'UPDATE', 'DELETE']);
    expect(triggers[0].new_values).toMatchObject({ id, organization_id: companyA, companyName: 'Comparada' });
    expect(triggers[1].new_values).toMatchObject({ industry: 'Servicios' });
    expect(triggers[2].old_values).toMatchObject({ id, industry: 'Servicios' });
    expect(triggers.every((row) => row.actor_user_id === person && row.organization_id === companyA)).toBe(true);
  });

  it('names the API key a program sent the change with, as audit_logs names it (R-16)', async () => {
    const apiKey = randomUUID();
    const id = await asRequest(
      companyA,
      async (manager) => {
        const created = manager.create(CUSTOMERS, { organizationId: companyA, companyName: 'Por integración' }) as Record<string, unknown>;
        return ((await manager.save(created)) as Record<string, unknown>)['id'] as string;
      },
      { origin: 'request POST /v1/customers', apiKeyId: apiKey },
    );

    const [logged]: Array<{ api_key_id: string | null }> = await db.admin.query(
      `SELECT api_key_id FROM audit_logs WHERE entity = 'customers' AND entity_id = $1 AND "actionType" = 'CREATE'`,
      [id],
    );
    expect(logged?.api_key_id).toBe(apiKey);
    const [inserted] = await changes('customers', id, 'INSERT');
    expect(inserted).toMatchObject({ actor_user_id: person, api_key_id: apiKey, origin: 'request POST /v1/customers' });

    // A request without a key records none, and the key of the one before does not linger.
    const [other] = await seedCustomers(companyA, 1);
    await asRequest(companyA, (manager) => manager.query(`UPDATE customers SET industry = 'Sin clave' WHERE id = $1`, [other]));
    const [update] = await changes('customers', other, 'UPDATE');
    expect(update.api_key_id).toBeNull();
  });

  it('records nothing for an UPDATE that changed nothing', async () => {
    const [id] = await seedCustomers(companyA, 1);
    await asRequest(companyA, (manager) => manager.query(`UPDATE customers SET industry = industry WHERE id = $1`, [id]));
    expect(await changes('customers', id, 'UPDATE')).toEqual([]);
  });

  it('names the roles and the program when a change comes from outside the application', async () => {
    const [id] = await seedCustomers(companyA, 1);
    await db.admin.query(`UPDATE customers SET industry = 'Corrección manual' WHERE id = $1`, [id]);

    const [{ role }] = await db.admin.query(`SELECT session_user AS role`);
    const updates = await changes('customers', id, 'UPDATE');
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      organization_id: companyA,
      actor_user_id: null,
      impersonator_user_id: null,
      database_role: role,
      session_role: role,
    });
    expect(updates[0].origin.startsWith(`sql:${role}`)).toBe(true);
    // And the company sees it in its own trail: a change to its data made by the platform.
    const seen = await db.asTenant(companyA, (manager) =>
      manager.query(`SELECT count(*)::int AS count FROM audit.row_changes WHERE entity_id = $1 AND operation = 'UPDATE'`, [id]),
    );
    expect(seen[0].count).toBe(1);
  });

  it("shows each company its own changes, and nobody else's", async () => {
    const [ofA] = await seedCustomers(companyA, 1);
    const [ofB] = await seedCustomers(companyB, 1);
    const visible = (manager: EntityManager) =>
      manager.query(`SELECT entity_id AS id FROM audit.row_changes WHERE entity_id = ANY($1) ORDER BY 1`, [[ofA, ofB]]);

    expect(await db.asTenant(companyA, visible)).toEqual([{ id: ofA }]);
    expect(await db.asTenant(companyB, visible)).toEqual([{ id: ofB }]);
    // No company, no trail.
    expect(await db.app.query(`SELECT count(*)::int AS count FROM audit.row_changes WHERE entity_id = ANY($1)`, [[ofA, ofB]])).toEqual([
      { count: 0 },
    ]);
  });

  it('gives the application no way to write, rewrite or stop the capture', async () => {
    await db.asTenant(companyA, async (manager) => {
      for (const sql of [
        `INSERT INTO audit.row_changes (origin, database_role, table_name, entity_id, row_key, operation)
         VALUES ('forjada', 'virtex_app', 'customers', 'x', '{}', 'INSERT')`,
        `UPDATE audit.row_changes SET origin = 'reescrita'`,
        `DELETE FROM audit.row_changes`,
        `TRUNCATE audit.row_changes`,
        `ALTER TABLE customers DISABLE TRIGGER audit_row_change`,
        `DROP TRIGGER audit_row_change ON customers`,
        `SET session_replication_role = replica`,
        `SELECT audit.capture_row_change()`,
        `CREATE OR REPLACE FUNCTION audit.is_secret_column(name text) RETURNS boolean LANGUAGE sql AS 'SELECT false'`,
      ]) {
        await expect(manager.query(sql)).rejects.toMatchObject({ code: '42501' });
      }
    });
    // It names the trail it reads (USAGE on `audit`), and nothing more: no CREATE there, and EXECUTE on
    // none of the capture's functions.
    expect(
      await db.app.query(
        `SELECT has_schema_privilege('audit', 'USAGE') AS "names",
                has_schema_privilege('audit', 'CREATE') AS "creates",
                (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                  WHERE n.nspname = 'audit' AND has_function_privilege(p.oid, 'EXECUTE')) AS "executes"`,
      ),
    ).toEqual([{ names: true, creates: false, executes: 0 }]);
  });

  it('records that a secret changed without copying it', async () => {
    const domain = randomUUID();
    const secret = `verificación-${randomUUID()}`;
    await asRequest(companyA, (manager) =>
      manager.query(`INSERT INTO organization_domains (id, organization_id, domain, verification_token) VALUES ($1, $2, $3, $4)`, [
        domain,
        companyA,
        `qa-${domain.slice(0, 8)}.example`,
        secret,
      ]),
    );

    const [insert] = await changes('organization_domains', domain, 'INSERT');
    expect(insert.new_values).toMatchObject({ domain: `qa-${domain.slice(0, 8)}.example`, verification_token: '[redactado]' });
    expect(JSON.stringify(insert)).not.toContain(secret);
  });

  it('refuses a change whose row cannot be written', async () => {
    const [id] = await seedCustomers(companyA, 1);
    const runner = db.admin.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query(`REVOKE INSERT ON audit.row_changes FROM virtex_audit_capture`);
      await expect(runner.query(`UPDATE customers SET industry = 'Sin rastro' WHERE id = $1`, [id])).rejects.toMatchObject({
        code: '42501',
      });
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
    const [{ industry }] = await db.admin.query(`SELECT industry FROM customers WHERE id = $1`, [id]);
    expect(industry).toBeNull();
  });

  it('records a TRUNCATE as one row for the whole table, with no company', async () => {
    const runner = db.admin.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      // A table of the transaction's own, with the trigger every audited table has: emptying a
      // shared table would wait for, or block, every other suite.
      await runner.query(`CREATE TEMP TABLE qa_emptied (id uuid PRIMARY KEY, organization_id uuid) ON COMMIT DROP`);
      await runner.query(`
        CREATE TRIGGER audit_row_truncate AFTER TRUNCATE ON qa_emptied
          FOR EACH STATEMENT EXECUTE FUNCTION audit.capture_row_change('column', 'id')`);
      await runner.query(`INSERT INTO qa_emptied VALUES (gen_random_uuid(), $1)`, [companyA]);
      await runner.query(`TRUNCATE qa_emptied`);
      const rows = await runner.query(
        `SELECT organization_id, entity_id, row_key, operation, old_values, new_values
           FROM audit.row_changes WHERE table_name = 'qa_emptied' AND transaction_id = pg_current_xact_id()`,
      );
      expect(rows).toEqual([
        { organization_id: null, entity_id: '*', row_key: {}, operation: 'TRUNCATE', old_values: null, new_values: null },
      ]);
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });

  /**
   * Deleting a company removes its rows by cascade, and cascades run past row-level security: the
   * company the connection acts for says nothing about the rows they take. The erasure is recorded
   * once; nothing of the company is copied into the trail by it, and no other company receives a row.
   */
  it("records an erasure once, and copies none of the erased company's rows", async () => {
    const erased = await createTestOrganization(db.admin, 'Auditoría por filas, borrada');
    const product = randomUUID();
    const priceList = randomUUID();
    const item = randomUUID();
    await db.asTenant(erased, async (manager) => {
      await manager.query(`INSERT INTO products (id, organization_id, name, price) VALUES ($1, $2, 'Producto', 10)`, [product, erased]);
      await manager.query(
        `INSERT INTO price_lists (id, organization_id, name, currency, "validFrom", "validTo")
         VALUES ($1, $2, 'Lista', 'DOP', '2026-01-01', '2026-12-31')`,
        [priceList, erased],
      );
      // A line of the list: its table has no company of its own, so the row takes the connection's.
      await manager.query(`INSERT INTO price_list_items (id, price_list_id, product_id, price) VALUES ($1, $2, $3, 9)`, [
        item,
        priceList,
        product,
      ]);
    });

    // Erased by an operator whose connection was left acting for another company.
    await db.admin.transaction(async (manager) => {
      await manager.query(`SELECT set_config('app.current_organization', $1, true)`, [companyB]);
      await manager.query(`DELETE FROM organizations WHERE id = $1`, [erased]);
    });

    const rows: Array<{ table_name: string; operation: string; organization_id: string | null }> = await db.admin.query(
      `SELECT table_name, operation, organization_id FROM audit.row_changes WHERE entity_id = ANY($1) ORDER BY id`,
      [[product, priceList, item, erased]],
    );
    expect(rows).toEqual([
      { table_name: 'products', operation: 'INSERT', organization_id: erased },
      { table_name: 'price_lists', operation: 'INSERT', organization_id: erased },
      { table_name: 'price_list_items', operation: 'INSERT', organization_id: erased },
      { table_name: 'organizations', operation: 'DELETE', organization_id: null },
    ]);
    const [{ count }] = await db.admin.query(
      `SELECT count(*)::int AS count FROM audit.row_changes WHERE organization_id = $1 AND entity_id = ANY($2)`,
      [companyB, [product, priceList, item]],
    );
    expect(count).toBe(0);
  });
});
