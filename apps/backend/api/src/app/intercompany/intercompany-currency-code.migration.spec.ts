import { DataSource, QueryRunner } from 'typeorm';
import { createTestOrganization, describeWithDb } from '../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../common/database/testing/migration-probe';
import { IntercompanyCurrencyCode1790203300000 } from '../database/migrations/1790203300000-IntercompanyCurrencyCode';

/**
 * An intercompany movement states its currency once, as a code the currency master knows
 * (IntercompanyCurrencyCode1790203300000, L-3).
 *
 * Runs on a database of its own, migrated to just before this migration: the movements are written
 * there as the table admitted them, with `currency` alone, lower-cased, or in both columns, and the
 * migration runs forward, back and forward again, each step in a transaction of its own as TypeORM
 * runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('IntercompanyCurrencyCode migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  let sender: string;
  let receiver: string;
  const ids: Record<string, string> = {};
  const migration = new IntercompanyCurrencyCode1790203300000();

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
  /** A movement written straight to the table, with the columns given. */
  const movement = async (columns: Record<string, string | null>) => {
    const names = Object.keys(columns);
    const [{ id }] = await q.query(
      `INSERT INTO intercompany_transactions (from_organization_id, to_organization_id, amount, description, ${names.join(', ')})
       VALUES ($1, $2, 10, 'QA L-3', ${names.map((_, i) => `$${i + 3}`).join(', ')}) RETURNING id`,
      [sender, receiver, ...Object.values(columns)],
    );
    return id as string;
  };
  const codes = async () =>
    Object.fromEntries(
      await Promise.all(
        Object.entries(ids).map(async ([name, id]) => [name, (await q.query(`SELECT currency_code FROM intercompany_transactions WHERE id = $1`, [id]))[0].currency_code]),
      ),
    );
  const columns = async () =>
    (
      await q.query(
        `SELECT column_name AS name, is_nullable AS nullable FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'intercompany_transactions' AND column_name IN ('currency', 'currency_code')
          ORDER BY column_name`,
      )
    ).map((c: { name: string; nullable: string }) => `${c.name}:${c.nullable}`);
  const constraints = async () =>
    (
      await q.query(
        `SELECT conname FROM pg_constraint WHERE conrelid = 'intercompany_transactions'::regclass
            AND conname IN ('CHK_intercompany_transactions_currency_code', 'FK_intercompany_transactions_currency') ORDER BY conname`,
      )
    ).map((c: { conname: string }) => c.conname);
  /** The SQLSTATE a write is refused with. */
  const refused = (write: Promise<unknown>) => write.then(() => 'accepted', (error: { code?: string }) => error.code);

  beforeAll(async () => {
    probe = await openMigrationProbe('intercompany_currency_code', migration);
    ds = probe.dataSource;
    sender = await createTestOrganization(ds, 'QA-l3-sender');
    receiver = await createTestOrganization(ds, 'QA-l3-receiver');
    q = ds.createQueryRunner();
  });

  afterAll(async () => {
    await q?.release();
    await probe?.drop();
  });

  it('stops on a movement it cannot settle, and names why, changing nothing', async () => {
    let conflicting = '';
    await committed(async () => {
      conflicting = await movement({ currency: 'DOP', currency_code: 'USD' });
    });
    await expect(committed(() => migration.up(q))).rejects.toThrow(/1 intercompany movement\(s\) name two different currencies, and 0/);
    await committed(() => q.query(`DELETE FROM intercompany_transactions WHERE id = $1`, [conflicting]));

    let unknown = '';
    await committed(async () => {
      unknown = await movement({ currency: 'XQZ', currency_code: null });
    });
    await expect(committed(() => migration.up(q))).rejects.toThrow(/and 1 name a currency the master does not know \(XQZ\)/);
    await committed(() => q.query(`DELETE FROM intercompany_transactions WHERE id = $1`, [unknown]));

    expect(await columns()).toEqual(['currency:NO', 'currency_code:YES']);
    expect(await constraints()).toEqual([]);
  });

  it('up fills the code from the old column, upper-cased, holds it to the master, and drops the old column', async () => {
    await committed(async () => {
      ids['old only'] = await movement({ currency: 'DOP', currency_code: null });
      ids['lower case'] = await movement({ currency: 'usd ', currency_code: null });
      ids['both'] = await movement({ currency: 'USD', currency_code: 'USD' });
    });

    await committed(() => migration.up(q));

    expect(await codes()).toEqual({ 'old only': 'DOP', 'lower case': 'USD', both: 'USD' });
    expect(await columns()).toEqual(['currency_code:NO']);
    expect(await constraints()).toEqual(['CHK_intercompany_transactions_currency_code', 'FK_intercompany_transactions_currency']);
    // What the table admitted before, it refuses now.
    await committed(async () => {
      expect(await refused(movement({ currency_code: null }))).toBe('23502');
    });
    await committed(async () => {
      expect(await refused(movement({ currency_code: 'dop' }))).toBe('23514');
    });
    await committed(async () => {
      expect(await refused(movement({ currency_code: 'XQZ' }))).toBe('23503');
    });
  });

  it('down brings the old column back, equal to the code, and the code nullable', async () => {
    await committed(() => migration.down(q));

    expect(await columns()).toEqual(['currency:NO', 'currency_code:YES']);
    expect(await constraints()).toEqual([]);
    const rows = await q.query(`SELECT currency, currency_code FROM intercompany_transactions WHERE id = ANY($1::uuid[])`, [Object.values(ids)]);
    expect(rows.every((row: { currency: string; currency_code: string }) => row.currency === row.currency_code)).toBe(true);
  });

  it('up again: one column, held to the master', async () => {
    await committed(() => migration.up(q));
    expect(await codes()).toEqual({ 'old only': 'DOP', 'lower case': 'USD', both: 'USD' });
    expect(await columns()).toEqual(['currency_code:NO']);
    expect(await constraints()).toEqual(['CHK_intercompany_transactions_currency_code', 'FK_intercompany_transactions_currency']);
  });
});
