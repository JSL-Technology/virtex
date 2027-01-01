import { DataSource, QueryRunner } from 'typeorm';
import {
  createTestOrganization,
  describeWithDb,
} from '../common/database/testing/integration-db';
import {
  MigrationProbe,
  openMigrationProbe,
} from '../common/database/testing/migration-probe';
import { AccountsStateTheirFirstDay1790203740000 } from '../database/migrations/1790203740000-AccountsStateTheirFirstDay';

/**
 * An account's first day is stated by whoever writes the account (AccountsStateTheirFirstDay1790203740000, L-9e).
 *
 * Runs on a database of its own, migrated to just before this migration. There an account written
 * without a first day takes the day of the session's `TimeZone`, and a validity window may end
 * before it begins. The migration then runs forward, back and forward again, each step in a
 * transaction of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('AccountsStateTheirFirstDay migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  let organizationId: string;
  const migration = new AccountsStateTheirFirstDay1790203740000();
  let code = 6100;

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
  /** Writes an account with only the columns given, and answers its first day, or the refusal. */
  const write = async (
    columns: Record<string, string | null>,
    timeZone = 'UTC',
  ): Promise<string> => {
    const names = [
      'organization_id',
      'code',
      'name',
      'type',
      'category',
      'nature',
      'version',
      ...Object.keys(columns),
    ];
    const values = [
      organizationId,
      String(code++),
      '{"es":"Cuenta"}',
      'EXPENSE',
      'OPERATING_EXPENSE',
      'DEBIT',
      '1',
      ...Object.values(columns),
    ];
    const runner = ds.createQueryRunner();
    try {
      await runner.startTransaction();
      await runner.query(`SELECT set_config('TimeZone', $1, true)`, [timeZone]);
      const [row] = await runner.query(
        `INSERT INTO accounts (${names.map((n) => `"${n}"`).join(', ')}) VALUES (${values.map((_, i) => `$${i + 1}`).join(', ')})
         RETURNING to_char(effective_from, 'YYYY-MM-DD') AS first`,
        values,
      );
      await runner.commitTransaction();
      return row.first as string;
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      const {
        code: sqlState,
        column,
        constraint,
      } = error as { code?: string; column?: string; constraint?: string };
      return `${sqlState}: ${column ?? constraint ?? ''}`;
    } finally {
      await runner.release();
    }
  };

  beforeAll(async () => {
    probe = await openMigrationProbe('accounts_first_day', migration);
    ds = probe.dataSource;
    q = ds.createQueryRunner();
    organizationId = await createTestOrganization(ds, 'QA-l9e first day', {
      country: 'DO',
    });
  });

  afterAll(async () => {
    await q?.release();
    await probe?.drop();
  });

  it('before it, an account written without a first day took the day of whichever session wrote it', async () => {
    // UTC+14 and UTC−11: twenty-five hours apart, so never on the same day.
    const east = await write({}, 'Pacific/Kiritimati');
    const west = await write({}, 'Pacific/Pago_Pago');
    expect(east).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(west).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(east).not.toBe(west);
  });

  it('stops on an account that ends before it begins, naming it and changing nothing', async () => {
    const [{ id }] = await ds.query(
      `INSERT INTO accounts (organization_id, code, name, type, category, nature, version, effective_from, effective_to)
       VALUES ($1, '6999', '{"es":"Invertida"}', 'EXPENSE', 'OPERATING_EXPENSE', 'DEBIT', 1, '2026-03-01', '2026-02-01') RETURNING id`,
      [organizationId],
    );

    await expect(committed(() => migration.up(q))).rejects.toThrow(
      `AccountsStateTheirFirstDay: 1 account(s) end before they begin; correct their dates, then run this again: ${id} (6999: 2026-03-01 → 2026-02-01)`,
    );
    const [{ fallback }] = await ds.query(
      `SELECT column_default AS fallback FROM information_schema.columns WHERE table_name = 'accounts' AND column_name = 'effective_from'`,
    );
    // `CURRENT_DATE`, as PostgreSQL stores it.
    expect(fallback).toBe("('now'::text)::date");

    await ds.query(
      `UPDATE accounts SET effective_to = '2026-03-31' WHERE id = $1`,
      [id],
    );
    await committed(() => migration.up(q));
  });

  it('after it, the first day is part of the row, and the window cannot end before it begins', async () => {
    expect(await write({})).toBe('23502: effective_from');
    expect(
      await write({ effective_from: '2026-01-01', effective_to: '2025-12-31' }),
    ).toBe('23514: CHK_accounts_validity');
    expect(
      await write({ effective_from: '2026-01-01', effective_to: '2026-01-01' }),
    ).toBe('2026-01-01');
    expect(
      await write({ effective_from: '2026-01-01' }, 'Pacific/Kiritimati'),
    ).toBe('2026-01-01');
  });

  it("leaves no column in the schema whose default is a day of the server's calendar", async () => {
    const defaults = await ds.query(
      `SELECT c.relname || '.' || a.attname || ' = ' || pg_get_expr(d.adbin, d.adrelid) AS column_default
         FROM pg_attrdef d
         JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
         JOIN pg_class c ON c.oid = d.adrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
          AND pg_get_expr(d.adbin, d.adrelid) ~* $1`,
      [
        // server-calendar-allow: the patterns this test forbids in a column default, not a use of them.
        String.raw`current_date|'now'::text\)::date|now\(\)\)?::date|localtimestamp`,
      ],
    );
    expect(defaults).toEqual([]);
  });

  it('goes back to the column it replaced, and forward again', async () => {
    await committed(() => migration.down(q));
    expect(await write({})).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(
      await write({ effective_from: '2026-01-01', effective_to: '2025-12-31' }),
    ).toBe('2026-01-01');
    await ds.query(
      `DELETE FROM accounts WHERE organization_id = $1 AND effective_to < effective_from`,
      [organizationId],
    );

    await committed(() => migration.up(q));
    expect(await write({})).toBe('23502: effective_from');
  });
});
