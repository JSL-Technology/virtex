import { DataSource } from 'typeorm';
import {
  createTestOrganization,
  describeWithDb,
} from './common/database/testing/integration-db';
import {
  MigrationProbe,
  openMigrationProbe,
} from './common/database/testing/migration-probe';
import { IssuersStateTheirKind1790203790000 } from './database/migrations/1790203790000-IssuersStateTheirKind';

/**
 * A company with a fiscal identifier says whether it is a juridical or a natural person, and so does
 * the signup that will create one (IssuersStateTheirKind1790203790000, L-8b3a).
 *
 * Runs on a database of its own, migrated to just before this migration: companies and signups are
 * written as the tables took them — an identifier with no kind, a kind no enum declares — and the
 * migration runs forward, back and forward again, each step in a transaction of its own as TypeORM
 * runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('IssuersStateTheirKind migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  const migration = new IssuersStateTheirKind1790203790000();

  const run = (step: 'up' | 'down') =>
    ds.transaction(async (manager) => migration[step](manager.queryRunner!));
  const refusal = (sql: string, params: unknown[]) =>
    ds.query(sql, params).then(
      () => 'accepted',
      (error: { code?: string; constraint?: string }) =>
        `${error.code}: ${error.constraint ?? ''}`,
    );

  let serial = 0;
  const company = async (
    taxId: string | null,
    kind: string | null,
  ): Promise<string> => {
    const id = await createTestOrganization(ds, `QA-l8b3a ${++serial}`);
    await ds.query(
      `UPDATE organizations SET tax_id = $2, taxpayer_kind = $3 WHERE id = $1`,
      [id, taxId, kind],
    );
    return id;
  };
  const signup = (taxId: string | null, kind: string | null) =>
    ds.query(
      `INSERT INTO pending_registrations (email, "firstName", "lastName", password_hash, organization_name, country_code, plan_slug, expires_at, tax_id, taxpayer_kind)
       VALUES ($1, 'Ana', 'QA', 'hash', 'QA SRL', 'DO', 'starter', now() + interval '1 hour', $2, $3) RETURNING id`,
      [`l8b3a-${++serial}@example.test`, taxId, kind],
    );

  beforeAll(async () => {
    probe = await openMigrationProbe('issuers_state_their_kind', migration);
    ds = probe.dataSource;
  });

  afterAll(async () => {
    await probe?.drop();
  });

  it('took an identifier without a kind, and any word for a kind, before it', async () => {
    const unstated = await company('131246753', null);
    const misnamed = await company('131246761', 'persona moral');
    expect(
      await ds.query(
        `SELECT taxpayer_kind FROM organizations WHERE id = ANY($1) ORDER BY tax_id`,
        [[unstated, misnamed]],
      ),
    ).toEqual([{ taxpayer_kind: null }, { taxpayer_kind: 'persona moral' }]);
    await ds.query(`DELETE FROM organizations WHERE id = ANY($1)`, [
      [unstated, misnamed],
    ]);
  });

  it('refuses a company with an identifier and no kind, naming it, and changes nothing', async () => {
    const unstated = await company('131246753', null);
    await expect(run('up')).rejects.toThrow(
      new RegExp(
        `1 row\\(s\\) of organizations hold a fiscal identifier without saying.*organizations ${unstated} \\(DO 131246753, no kind\\)`,
      ),
    );
    expect(
      await ds.query(
        `SELECT count(*)::int AS n FROM pg_constraint WHERE conname IN ('CK_organizations_taxpayer_kind', 'CK_pending_registrations_taxpayer_kind')`,
      ),
    ).toEqual([{ n: 0 }]);
    // What the refusal asks for, done: the migration then goes through.
    await ds.query(
      `UPDATE organizations SET taxpayer_kind = 'company' WHERE id = $1`,
      [unstated],
    );
  });

  it('refuses a signup that states its kind with a word the product does not declare', async () => {
    const [{ id }] = await signup('131246788', 'moral');
    await expect(run('up')).rejects.toThrow(
      new RegExp(
        `1 row\\(s\\) of pending_registrations .*pending_registrations ${id} \\(DO 131246788, moral\\)`,
      ),
    );
    await ds.query(
      `UPDATE pending_registrations SET taxpayer_kind = 'company' WHERE id = $1`,
      [id],
    );
  });

  it('after it, an identifier states its kind in both tables, and a company without one need not', async () => {
    await run('up');

    const bare = await company(null, null);
    expect(
      await refusal(
        `UPDATE organizations SET tax_id = '131246796' WHERE id = $1`,
        [bare],
      ),
    ).toBe('23514: CK_organizations_taxpayer_kind');
    expect(
      await refusal(
        `UPDATE organizations SET tax_id = '131246796', taxpayer_kind = 'moral' WHERE id = $1`,
        [bare],
      ),
    ).toBe('23514: CK_organizations_taxpayer_kind');
    expect(
      await refusal(
        `UPDATE organizations SET tax_id = '131246796', taxpayer_kind = 'individual' WHERE id = $1`,
        [bare],
      ),
    ).toBe('accepted');
    expect(
      await refusal(
        `UPDATE organizations SET taxpayer_kind = NULL WHERE id = $1`,
        [bare],
      ),
    ).toBe('23514: CK_organizations_taxpayer_kind');

    expect(
      await signup('131246818', null).then(
        () => 'accepted',
        (error: { constraint?: string }) => error.constraint,
      ),
    ).toBe('CK_pending_registrations_taxpayer_kind');
    expect(await signup(null, null).then(() => 'accepted')).toBe('accepted');
  });

  it('goes back and forward again', async () => {
    await run('down');
    const unstated = await company('131246826', null);
    await ds.query(
      `UPDATE organizations SET taxpayer_kind = 'company' WHERE id = $1`,
      [unstated],
    );
    await run('up');
    expect(
      await ds.query(
        `SELECT conname FROM pg_constraint WHERE conname IN ('CK_organizations_taxpayer_kind', 'CK_pending_registrations_taxpayer_kind') ORDER BY 1`,
      ),
    ).toEqual([
      { conname: 'CK_organizations_taxpayer_kind' },
      { conname: 'CK_pending_registrations_taxpayer_kind' },
    ]);
  });
});
