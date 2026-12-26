import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';
import { createTestOrganization, describeWithDb } from '../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../common/database/testing/migration-probe';
import { RowChangesInTheAuditSchema1790203000000 } from '../database/migrations/1790203000000-RowChangesInTheAuditSchema';

/**
 * The row trail lives with its capture in `audit`, and each company read has a name of its own
 * (RowChangesInTheAuditSchema1790203000000).
 *
 * Runs on a database of its own, migrated to just before this migration. A change is committed there
 * before the move, so the trail holds a row; the migration then runs forward, back and forward again,
 * each step in a transaction of its own as TypeORM runs it. After each step the capture writes one
 * more change, and the suite reads it back where that step says the trail lives.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('RowChangesInTheAuditSchema migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  let org: string;
  let other: string;
  let domain: string;
  let appRole: boolean;
  const migration = new RowChangesInTheAuditSchema1790203000000();

  const committed = async (work: () => Promise<unknown>) => {
    await q.startTransaction();
    try {
      await work();
      await q.commitTransaction();
    } catch (error) {
      await q.rollbackTransaction();
      throw error;
    }
  };
  /** One more change to the audited row, committed: the capture writes it wherever it writes now. */
  const change = (note: string) =>
    committed(() => q.query(`UPDATE organization_domains SET domain = $2 WHERE id = $1`, [domain, `${note}-${randomUUID()}.example`]));
  const trail = (table: string) =>
    q.query(`SELECT id::text AS id, operation FROM ${table} WHERE entity_id = $1 ORDER BY id`, [domain]) as Promise<
      { id: string; operation: string }[]
    >;
  const where = async () =>
    (
      await q.query(
        `SELECT to_regclass('public.audit_row_changes') IS NOT NULL AS "public", to_regclass('audit.row_changes') IS NOT NULL AS "audit"`,
      )
    )[0];
  const policies = async (table: string) =>
    (
      await q.query(
        `SELECT coalesce(array_agg(policyname::text ORDER BY policyname), '{}') AS names
           FROM pg_policies WHERE schemaname || '.' || tablename = $1`,
        [table],
      )
    )[0].names as string[];
  /** What `virtex_app` sees of the trail, acting as a company. */
  const appReads = async (table: string, company: string) => {
    await q.startTransaction();
    try {
      await q.query(`SET LOCAL ROLE virtex_app`);
      await q.query(`SELECT set_config('app.current_organization', $1, true)`, [company]);
      return (await q.query(`SELECT count(*)::int AS n FROM ${table} WHERE entity_id = $1`, [domain]))[0].n as number;
    } finally {
      await q.rollbackTransaction();
    }
  };

  beforeAll(async () => {
    probe = await openMigrationProbe('row_changes_in_the_audit_schema', migration);
    ds = probe.dataSource;
    org = await createTestOrganization(ds, 'QA-row-changes-audit-schema');
    other = await createTestOrganization(ds, 'QA-row-changes-audit-schema-other');
    q = ds.createQueryRunner();
    [{ appRole }] = await q.query(`SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') AS "appRole"`);
    domain = randomUUID();
    await committed(() =>
      q.query(`INSERT INTO organization_domains (id, organization_id, domain, verification_token) VALUES ($1, $2, $3, $4)`, [
        domain,
        org,
        `before-${randomUUID()}.example`,
        `token-${randomUUID()}`,
      ]),
    );
  });

  afterAll(async () => {
    await q?.release();
    await probe?.drop();
  });

  let before: { id: string; operation: string }[];

  it('up moves the trail with its rows, and the capture goes on writing to it', async () => {
    before = await trail('public.audit_row_changes');
    expect(before.map((row) => row.operation)).toEqual(['INSERT']);

    await committed(() => migration.up(q));

    expect(await where()).toEqual({ public: false, audit: true });
    expect(await trail('audit.row_changes')).toEqual(before);
    await change('after-up');
    const after = await trail('audit.row_changes');
    expect(after.map((row) => row.operation)).toEqual(['INSERT', 'UPDATE']);
    // The sequence moved and was renamed with its table: the next id follows the last.
    expect(BigInt(after[1].id)).toBeGreaterThan(BigInt(after[0].id));
    expect(await q.query(`SELECT pg_get_serial_sequence('audit.row_changes', 'id') AS seq`)).toEqual([{ seq: 'audit.row_changes_id_seq' }]);
    expect(
      await q.query(
        `SELECT conname::text AS name FROM pg_constraint WHERE conrelid = 'audit.row_changes'::regclass AND contype IN ('p', 'c') ORDER BY 1`,
      ),
    ).toEqual([{ name: 'CHK_row_changes_operation' }, { name: 'PK_row_changes' }]);
  });

  it('each company read has a name of its own, and virtex_app reads only its company\'s rows', async () => {
    // `schema_owner` is the one every table under row-level security carries for the schema's owner (R-14).
    expect(await policies('audit.row_changes')).toEqual(['row_changes_capture', 'row_changes_capture_reads_erasures', 'row_changes_company_read', 'schema_owner']);
    expect(await policies('public.organization_people')).toEqual(['organization_people_company_read', 'organization_people_directory', 'schema_owner']);
    if (!appRole) return;
    expect(await appReads('audit.row_changes', org)).toBe(2);
    expect(await appReads('audit.row_changes', other)).toBe(0);
    expect(
      await q.query(
        `SELECT has_schema_privilege('virtex_app', 'audit', 'USAGE') AS "names", has_schema_privilege('virtex_app', 'audit', 'CREATE') AS "creates"`,
      ),
    ).toEqual([{ names: true, creates: false }]);
  });

  it('down puts the trail back in public, rows and capture included', async () => {
    const moved = await trail('audit.row_changes');
    await committed(() => migration.down(q));

    expect(await where()).toEqual({ public: true, audit: false });
    expect(await trail('public.audit_row_changes')).toEqual(moved);
    await change('after-down');
    expect((await trail('public.audit_row_changes')).map((row) => row.operation)).toEqual(['INSERT', 'UPDATE', 'UPDATE']);
    expect(await policies('public.audit_row_changes')).toEqual(['row_changes_capture', 'row_changes_capture_reads_erasures', 'schema_owner', 'tenant_isolation']);
    expect(await policies('public.organization_people')).toEqual(['organization_people_directory', 'schema_owner', 'tenant_isolation']);
    if (appRole) {
      expect(await q.query(`SELECT has_schema_privilege('virtex_app', 'audit', 'USAGE') AS "names"`)).toEqual([{ names: false }]);
    }
  });

  it('up again: the same rows, in audit, and the capture writes there', async () => {
    const back = await trail('public.audit_row_changes');
    await committed(() => migration.up(q));

    expect(await where()).toEqual({ public: false, audit: true });
    expect(await trail('audit.row_changes')).toEqual(back);
    await change('after-up-again');
    expect((await trail('audit.row_changes')).map((row) => row.operation)).toEqual(['INSERT', 'UPDATE', 'UPDATE', 'UPDATE']);
  });
});
