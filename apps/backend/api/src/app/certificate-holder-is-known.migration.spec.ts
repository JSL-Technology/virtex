import { DataSource } from 'typeorm';
import {
  createTestOrganization,
  describeWithDb,
} from './common/database/testing/integration-db';
import {
  MigrationProbe,
  openMigrationProbe,
} from './common/database/testing/migration-probe';
import { CertificateHolderIsKnown1790204200000 } from './database/migrations/1790204200000-CertificateHolderIsKnown';

/**
 * A stored signing certificate says who it was issued to (CertificateHolderIsKnown1790204200000,
 * L-16): the identifier and the kind, always, and the migration stops — changing nothing — on a
 * row that does not say it, naming it, rather than inventing a holder.
 *
 * Runs on a database of its own, migrated to just before this migration, each step in a transaction
 * of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('CertificateHolderIsKnown migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let organizationId: string;
  const migration = new CertificateHolderIsKnown1790204200000();

  const run = (step: 'up' | 'down') =>
    ds.transaction(async (manager) => migration[step](manager.queryRunner!));

  const insert = (
    holderTaxId: string | null,
    holderKind: string | null,
    runner: { query: DataSource['query'] } = ds,
  ) =>
    runner.query(
      `INSERT INTO signing_certificates (organization_id, regime, alias, encrypted_pfx, encrypted_password, is_active, holder_tax_id, holder_kind)
       VALUES ($1, 'DGII', 'QA-L16', 'sellado', 'sellado', false, $2, $3) RETURNING id`,
      [organizationId, holderTaxId, holderKind],
    );

  /** Whether the database takes a certificate with this holder, leaving nothing behind. */
  const takes = async (
    holderTaxId: string | null,
    holderKind: string | null,
  ): Promise<boolean> => {
    const runner = ds.createQueryRunner();
    await runner.startTransaction();
    try {
      await insert(holderTaxId, holderKind, runner);
      return true;
    } catch (error) {
      if (!/holder_tax_id|holder_kind/.test((error as Error).message))
        throw error;
      return false;
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  };

  const nullable = async () =>
    (
      await ds.query(
        `SELECT column_name, is_nullable FROM information_schema.columns
          WHERE table_name = 'signing_certificates' AND column_name IN ('holder_tax_id', 'holder_kind') ORDER BY 1`,
      )
    ).map(
      (row: { column_name: string; is_nullable: string }) =>
        `${row.column_name}:${row.is_nullable}`,
    );

  beforeAll(async () => {
    probe = await openMigrationProbe('certificate_holder_is_known', migration);
    ds = probe.dataSource;
    organizationId = await createTestOrganization(ds, 'QA-L16 titular');
  });

  afterAll(async () => {
    await probe?.drop();
  });

  it('stops on a certificate that does not say who it was issued to, naming it and changing nothing', async () => {
    const [{ id: unknown }] = await insert(null, null);
    const [{ id: blank }] = await insert('  ', 'company');

    const stopped = await run('up').then(
      () => null,
      (error: Error) => error.message,
    );
    expect(stopped).toContain(
      '2 signing certificate(s) do not say who they were issued to',
    );
    expect(stopped).toContain(unknown);
    expect(stopped).toContain(blank);
    expect(await nullable()).toEqual(['holder_kind:YES', 'holder_tax_id:YES']);

    await ds.query(`DELETE FROM signing_certificates WHERE id = ANY($1)`, [
      [unknown, blank],
    ]);
  });

  it('makes both facts required once every certificate says them, keeping the rows', async () => {
    const [{ id }] = await insert('130456781', 'company');
    await run('up');

    expect(await nullable()).toEqual(['holder_kind:NO', 'holder_tax_id:NO']);
    expect(
      await ds.query(
        `SELECT holder_tax_id, holder_kind FROM signing_certificates WHERE id = $1`,
        [id],
      ),
    ).toEqual([{ holder_tax_id: '130456781', holder_kind: 'company' }]);
  });

  it('refuses a certificate without its holder, with a blank one, or of another kind', async () => {
    expect(await takes('130456781', 'company')).toBe(true);
    expect(await takes('00112345678', 'person')).toBe(true);
    expect(await takes(null, 'company')).toBe(false);
    expect(await takes('130456781', null)).toBe(false);
    expect(await takes('', 'company')).toBe(false);
    expect(await takes('130456781', 'representative')).toBe(false);
  });

  it('goes back, letting both be null again, and forward again', async () => {
    await run('down');
    expect(await takes(null, null)).toBe(true);
    expect(await takes('130456781', 'representative')).toBe(false);
    await run('up');
    expect(await takes(null, 'company')).toBe(false);
  });
});
