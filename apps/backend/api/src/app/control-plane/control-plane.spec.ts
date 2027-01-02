import { DataSource, EntityManager, QueryRunner } from 'typeorm';
import { AppRoleHarness, describeWithDb, newId, openAppRoleHarness, openTestDataSource } from '../common/database/testing/integration-db';
import { ControlPlaneService } from './control-plane.service';
import { SubscriptionsService } from './subscriptions/subscriptions.service';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

/**
 * The control plane's directory, against PostgreSQL: the invariants the database keeps for every
 * path (`ControlPlaneTenancy1789900000000`) and the procedures that change it on purpose.
 *
 * Raw SQL for the invariants, deliberately: the question is what the schema permits whoever writes,
 * not what a service happens to check before it writes.
 */
// F-31: inserts companies itself — the placement trigger fires on the INSERT, and what it does with one that names a tenant, one that repeats an id and one the application role writes is the subject.
describeWithDb('control plane', () => {
  jest.setTimeout(120_000);

  let ds: DataSource;
  let controlPlane: ControlPlaneService;
  const companies: string[] = [];
  const users: string[] = [];

  /** A company inserted the way any fixture or import inserts one: without saying where it goes. */
  async function company(label: string, tenantId?: string, run: Pick<EntityManager, 'query'> = ds): Promise<string> {
    const id = await newId(ds);
    await run.query(
      `INSERT INTO "organizations" ("id", "legal_name", "country", "timezone", "books_language"${tenantId ? ', "tenant_id"' : ''})
       VALUES ($1, $2, 'DO', 'America/Santo_Domingo', 'es'${tenantId ? ', $3' : ''})`,
      tenantId ? [id, `QA ${label} ${id.slice(0, 8)}`, tenantId] : [id, `QA ${label} ${id.slice(0, 8)}`],
    );
    companies.push(id);
    return id;
  }

  async function placement(organizationId: string) {
    const [row] = await ds.query(
      `SELECT o."legal_name" AS "legalName", t."id" AS "tenantId", t."status", t."cell_code" AS "cell",
              s."id" AS "customerId", s."name" AS "customerName"
         FROM "organizations" o
         JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id"
         JOIN "control_plane"."subscriber_organizations" s ON s."id" = t."subscriber_organization_id"
        WHERE o."id" = $1`,
      [organizationId],
    );
    return row as { legalName: string; tenantId: string; status: string; cell: string; customerId: string; customerName: string };
  }

  const exists = async (table: 'tenants' | 'subscriber_organizations', id: string) =>
    (await ds.query(`SELECT 1 FROM "control_plane"."${table}" WHERE "id" = $1`, [id])).length === 1;

  /**
   * Runs `work` in a transaction that is always rolled back: whatever it changes — a cell closed to
   * newcomers, a tenant suspended — never outlives the test, and an assertion that fails inside it
   * fails the test instead of being swallowed by a rollback.
   */
  async function rolledBack(work: (runner: QueryRunner) => Promise<void>): Promise<void> {
    const runner = ds.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await work(runner);
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  }

  /** Runs `work` as the move procedure does: in a transaction that says it is the procedure. */
  async function asMoveProcedure(work: (manager: EntityManager) => Promise<unknown>): Promise<void> {
    await ds.transaction(async (manager) => {
      await manager.query(`SELECT set_config('app.tenant_move', 'on', true)`);
      await work(manager);
    });
  }

  async function person(): Promise<string> {
    const id = await newId(ds);
    await ds.query(`INSERT INTO users (id, email, "firstName", "lastName", status) VALUES ($1, $2, 'QA', 'Plano', 'ACTIVE')`, [
      id,
      `qa-control-plane-${id}@virtex.test`,
    ]);
    users.push(id);
    return id;
  }

  beforeAll(async () => {
    ds = await openTestDataSource();
    controlPlane = new ControlPlaneService(new TenantUnitOfWork(ds), new SubscriptionsService());
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    await ds.query(`DELETE FROM "organizations" WHERE "id" = ANY($1::uuid[])`, [companies]);
    await ds.query(`DELETE FROM "users" WHERE "id" = ANY($1::uuid[])`, [users]);
    await ds.destroy();
  });

  // ── Placement ──────────────────────────────────────────────────────────────────────────────

  it('makes a company created without a tenant a customer of its own, in the active pool cell, named after it', async () => {
    const id = await company('Suelta');
    const placed = await placement(id);
    expect(placed).toMatchObject({ status: 'ACTIVE', cell: 'primary', customerName: placed.legalName });
  });

  it('puts a company created in a named tenant there, and refuses a tenant that is not open', async () => {
    const parent = await company('Matriz');
    const { tenantId } = await placement(parent);
    const sibling = await company('Hermana', tenantId);
    expect((await placement(sibling)).tenantId).toBe(tenantId);

    await rolledBack(async (runner) => {
      await runner.query(`UPDATE "control_plane"."tenants" SET "status" = 'SUSPENDED' WHERE "id" = $1`, [tenantId]);
      await expect(company('En tenant suspendido', tenantId, runner)).rejects.toThrow(/does not take new legal entities/);
    });
    expect((await placement(parent)).status).toBe('ACTIVE');
  });

  it('places nothing for an insert that names a company already there (ON CONFLICT … DO NOTHING)', async () => {
    const id = await company('Existente');
    const placed = await placement(id);
    // A name nothing else carries: a placement would name its customer and its tenant after it. The
    // whole table is not counted, because every suite running beside this one adds and removes
    // companies — and with them their customers — while it runs.
    const repeated = `QA repetida ${id.slice(0, 8)}`;
    await ds.query(
      `INSERT INTO "organizations" ("id", "legal_name", "country", "timezone", "books_language") VALUES ($1, $2, 'DO', 'America/Santo_Domingo', 'es')
       ON CONFLICT ("id") DO NOTHING`,
      [id, repeated],
    );
    const [{ customers }] = await ds.query(
      `SELECT count(*)::int AS "customers" FROM "control_plane"."subscriber_organizations" WHERE "name" = $1`,
      [repeated],
    );
    expect(customers).toBe(0);
    expect(await placement(id)).toEqual(placed);
  });

  it('refuses a new company when no active pool cell has room', async () => {
    // The cells are closed to newcomers, or full, only inside a transaction that is rolled back.
    await rolledBack(async (runner) => {
      await runner.query(`UPDATE "control_plane"."cells" SET "status" = 'DRAINING' WHERE "isolation_tier" = 'POOL'`);
      await expect(company('Sin celda', undefined, runner)).rejects.toThrow(/No active pool cell has room/);
    });
    await rolledBack(async (runner) => {
      await runner.query(
        `UPDATE "control_plane"."cells" c SET "max_tenants" = (
           SELECT count(*) FROM "control_plane"."tenants" t WHERE t."cell_code" = c."code" AND t."status" <> 'CLOSED'
         ) WHERE c."isolation_tier" = 'POOL'`,
      );
      await expect(company('Celda llena', undefined, runner)).rejects.toThrow(/No active pool cell has room/);
    });
    expect((await ds.query(`SELECT "status", "max_tenants" FROM "control_plane"."cells" WHERE "code" = 'primary'`))[0]).toEqual({
      status: 'ACTIVE',
      max_tenants: null,
    });
  });

  // ── Changing tenant ────────────────────────────────────────────────────────────────────────

  it('refuses an ordinary update of a company\'s tenant', async () => {
    const a = await company('Quieta');
    const b = await company('Otra');
    await expect(
      ds.query(`UPDATE "organizations" SET "tenant_id" = $2 WHERE "id" = $1`, [a, (await placement(b)).tenantId]),
    ).rejects.toThrow(/changes tenant only through the move procedure/);
  });

  it('moves a company within its cell through the procedure, and removes the tenant and the customer it empties', async () => {
    const stays = await company('Destino');
    const moves = await company('Mudada');
    const target = await placement(stays);
    const left = await placement(moves);
    await asMoveProcedure((manager) => manager.query(`UPDATE "organizations" SET "tenant_id" = $2 WHERE "id" = $1`, [moves, target.tenantId]));
    expect((await placement(moves)).tenantId).toBe(target.tenantId);
    expect(await exists('tenants', left.tenantId)).toBe(false);
    expect(await exists('subscriber_organizations', left.customerId)).toBe(false);
  });

  it('refuses a move to another cell: an update moves no rows, so the data would stay behind', async () => {
    const id = await company('Sin salir de su celda');
    const cell = `qa-silo-${(await newId(ds)).slice(0, 8)}`;
    await ds.query(`INSERT INTO "control_plane"."cells" ("code", "region", "isolation_tier") VALUES ($1, 'qa', 'SILO')`, [cell]);
    const [{ id: customer }] = await ds.query(
      `INSERT INTO "control_plane"."subscriber_organizations" ("name") VALUES ('QA silo') RETURNING "id"`,
    );
    const [{ id: silo }] = await ds.query(
      `INSERT INTO "control_plane"."tenants" ("subscriber_organization_id", "cell_code") VALUES ($1, $2) RETURNING "id"`,
      [customer, cell],
    );
    try {
      await expect(
        asMoveProcedure((manager) => manager.query(`UPDATE "organizations" SET "tenant_id" = $2 WHERE "id" = $1`, [id, silo])),
      ).rejects.toThrow(/leaves its cell by copying its data/);
      expect((await placement(id)).cell).toBe('primary');
    } finally {
      await ds.query(`DELETE FROM "control_plane"."tenants" WHERE "id" = $1`, [silo]);
      await ds.query(`DELETE FROM "control_plane"."subscriber_organizations" WHERE "id" = $1`, [customer]);
      await ds.query(`DELETE FROM "control_plane"."cells" WHERE "code" = $1`, [cell]);
    }
  });

  // ── Removal ────────────────────────────────────────────────────────────────────────────────

  it('removes a tenant, and its customer, when its last company is deleted — and only then', async () => {
    const first = await company('Primera');
    const { tenantId, customerId } = await placement(first);
    const second = await company('Segunda', tenantId);

    await ds.query(`DELETE FROM "organizations" WHERE "id" = $1`, [first]);
    expect(await exists('tenants', tenantId)).toBe(true);

    await ds.query(`DELETE FROM "organizations" WHERE "id" = $1`, [second]);
    expect(await exists('tenants', tenantId)).toBe(false);
    // The customer's name was the company's: an erasure request must not leave it behind.
    expect(await exists('subscriber_organizations', customerId)).toBe(false);
  });

  // ── The service ────────────────────────────────────────────────────────────────────────────

  it('answers where each company lives, and leaves out one that does not exist', async () => {
    const id = await company('Consultada');
    const missing = await newId(ds);
    const tenants = await controlPlane.tenantsOf([id, missing]);
    expect(tenants.get(id)).toBe((await placement(id)).tenantId);
    expect(tenants.has(missing)).toBe(false);
  });

  it('records the founder as the owner of the contract, once, and tells owners from other members', async () => {
    const id = await company('Fundada');
    const founder = await person();
    const member = await person();
    await controlPlane.recordFounder(ds.manager, id, founder);
    await controlPlane.recordFounder(ds.manager, id, founder);
    const { customerId } = await placement(id);
    await ds.query(
      `INSERT INTO "control_plane"."organization_members" ("subscriber_organization_id", "user_id", "role") VALUES ($1, $2, 'MEMBER')`,
      [customerId, member],
    );
    expect(await ds.query(`SELECT "role" FROM "control_plane"."organization_members" WHERE "user_id" = $1`, [founder])).toEqual([
      { role: 'OWNER' },
    ]);
    expect(await controlPlane.administersContract(ds.manager, customerId, founder)).toBe(true);
    expect(await controlPlane.administersContract(ds.manager, customerId, member)).toBe(false);
  });

  it('creates the companies of a group only in an open tenant, saying which company refused', async () => {
    const parent = await company('Matriz cerrada');
    const { tenantId, legalName } = await placement(parent);
    expect(await controlPlane.tenantForNewMemberOf(ds.manager, parent)).toBe(tenantId);
    await rolledBack(async (runner) => {
      await runner.query(`UPDATE "control_plane"."tenants" SET "status" = 'MOVING' WHERE "id" = $1`, [tenantId]);
      await expect(controlPlane.tenantForNewMemberOf(runner.manager, parent)).rejects.toMatchObject({
        messageKey: 'organizations.tenant_not_accepting_companies',
        params: { company: legalName },
      });
    });
  });

  it('refuses to join a company of another cell to a group, naming it', async () => {
    const parent = await company('Matriz en pool');
    const cell = `qa-silo-${(await newId(ds)).slice(0, 8)}`;
    const admin = await person();
    await ds.query(`INSERT INTO "control_plane"."cells" ("code", "region", "isolation_tier") VALUES ($1, 'qa', 'SILO')`, [cell]);
    const [{ id: customer }] = await ds.query(
      `INSERT INTO "control_plane"."subscriber_organizations" ("name") VALUES ('QA silo') RETURNING "id"`,
    );
    const [{ id: silo }] = await ds.query(
      `INSERT INTO "control_plane"."tenants" ("subscriber_organization_id", "cell_code") VALUES ($1, $2) RETURNING "id"`,
      [customer, cell],
    );
    const remote = await company('En silo', silo);
    try {
      await expect(controlPlane.joinGroup(ds.manager, parent, remote, admin)).rejects.toMatchObject({
        messageKey: 'organizations.subsidiary_in_another_cell',
        params: { company: (await placement(remote)).legalName },
      });
      expect((await placement(remote)).tenantId).toBe(silo);
    } finally {
      await ds.query(`DELETE FROM "organizations" WHERE "id" = $1`, [remote]);
      await ds.query(`DELETE FROM "control_plane"."cells" WHERE "code" = $1`, [cell]);
    }
  });
});

/**
 * The same directory as production uses it: connected as `virtex_app`, which reads it and keeps the
 * members of each contract, but writes tenants and customers only through the database's functions.
 */
describeWithDb('control plane (as virtex_app)', () => {
  jest.setTimeout(120_000);
  // Through the role harness: it used to need the role's password, and without it the suite was
  // skipped — locally, always (AUDIT-005). The suite above is the operator's: it suspends tenants
  // and drains cells in the transaction that then inserts, which only the schema owner does.
  let roles: AppRoleHarness;
  let owner: DataSource;
  let app: DataSource;
  const companies: string[] = [];

  beforeAll(async () => {
    roles = await openAppRoleHarness();
    ({ app, admin: owner } = roles);
  });

  afterAll(async () => {
    if (owner?.isInitialized) {
      await owner.query(`DELETE FROM "organizations" WHERE "id" = ANY($1::uuid[])`, [companies]);
    }
    await roles?.close();
  });

  it('reads the directory, but cannot create, change or delete a tenant or a customer by itself', async () => {
    await expect(app.query(`SELECT count(*) FROM "control_plane"."cells"`)).resolves.toBeDefined();
    await expect(app.query(`SELECT count(*) FROM "control_plane"."tenants"`)).resolves.toBeDefined();
    await expect(app.query(`INSERT INTO "control_plane"."subscriber_organizations" ("name") VALUES ('QA intruso')`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(app.query(`UPDATE "control_plane"."tenants" SET "status" = 'CLOSED' WHERE false`)).rejects.toThrow(/permission denied/);
    await expect(app.query(`DELETE FROM "control_plane"."subscriber_organizations" WHERE false`)).rejects.toThrow(/permission denied/);
    await expect(app.query(`DELETE FROM "control_plane"."cells" WHERE false`)).rejects.toThrow(/permission denied/);
  });

  it('still places a new company, moves it through the procedure and releases what the move empties', async () => {
    const id = await newId(owner);
    const destination = await newId(owner);
    for (const [companyId, label] of [
      [id, 'Como la aplicación'],
      [destination, 'Destino de la aplicación'],
    ] as const) {
      await app.query(`INSERT INTO "organizations" ("id", "legal_name", "country", "timezone", "books_language") VALUES ($1, $2, 'DO', 'America/Santo_Domingo', 'es')`, [
        companyId,
        `QA ${label} ${companyId.slice(0, 8)}`,
      ]);
      companies.push(companyId);
    }
    const tenantOf = async (companyId: string) =>
      (await app.query(`SELECT "tenant_id" FROM "organizations" WHERE "id" = $1`, [companyId]))[0].tenant_id as string;
    const left = await tenantOf(id);
    const target = await tenantOf(destination);
    expect(left).not.toBe(target);

    await expect(app.query(`UPDATE "organizations" SET "tenant_id" = $2 WHERE "id" = $1`, [id, target])).rejects.toThrow(
      /changes tenant only through the move procedure/,
    );
    await app.transaction(async (manager) => {
      await manager.query(`SELECT set_config('app.tenant_move', 'on', true)`);
      await manager.query(`UPDATE "organizations" SET "tenant_id" = $2 WHERE "id" = $1`, [id, target]);
    });
    expect(await tenantOf(id)).toBe(target);
    expect(await app.query(`SELECT 1 FROM "control_plane"."tenants" WHERE "id" = $1`, [left])).toHaveLength(0);
  });

  it('records the founder of a company as the owner of its contract', async () => {
    const id = await newId(owner);
    await app.query(`INSERT INTO "organizations" ("id", "legal_name", "country", "timezone", "books_language") VALUES ($1, $2, 'DO', 'America/Santo_Domingo', 'es')`, [
      id,
      `QA Fundada por la aplicación ${id.slice(0, 8)}`,
    ]);
    companies.push(id);
    const founder = await newId(owner);
    await owner.query(`INSERT INTO users (id, email, "firstName", "lastName", status) VALUES ($1, $2, 'QA', 'App', 'ACTIVE')`, [
      founder,
      `qa-control-plane-app-${founder}@virtex.test`,
    ]);
    try {
      const service = new ControlPlaneService(new TenantUnitOfWork(app), new SubscriptionsService());
      await service.recordFounder(app.manager, id, founder);
      const [{ customer }] = await app.query(
        `SELECT t."subscriber_organization_id" AS "customer" FROM "organizations" o JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id" WHERE o."id" = $1`,
        [id],
      );
      expect(await service.administersContract(app.manager, customer, founder)).toBe(true);
    } finally {
      await owner.query(`DELETE FROM "users" WHERE "id" = $1`, [founder]);
    }
  });
});
