import { DataSource } from 'typeorm';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';
import { StoragePendingDeletion } from './entities/storage-pending-deletion.entity';
import { backoffMs, StorageReclaimer } from './storage-reclaimer.service';
import { StorageService } from './storage.service';

/**
 * An object let go of is deleted, or remembered until it is: a store that refuses a deletion leaves
 * a record, the sweep retries it later, and the caller's own work is never undone for it.
 */
describe('StorageReclaimer', () => {
  let dataSource: DataSource;
  const objects = new Set<string>();
  let refusing = false;
  const storage = {
    delete: jest.fn(async (key: string) => {
      if (refusing) throw new Error('store unavailable');
      objects.delete(key);
    }),
  };
  let reclaimer: StorageReclaimer;
  const KEYS = ['test-reclaimer/a.pdf', 'test-reclaimer/b.pdf'];

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'],
      port: Number(process.env['DB_PORT'] ?? 5432),
      username: process.env['DB_USERNAME'],
      password: process.env['DB_PASSWORD'] || undefined,
      database: process.env['DB_NAME'],
      synchronize: false,
      logging: false,
      entities: [StoragePendingDeletion],
    });
    await dataSource.initialize();
    reclaimer = new StorageReclaimer(storage as unknown as StorageService, new TenantUnitOfWork(dataSource));
  });

  beforeEach(async () => {
    refusing = false;
    storage.delete.mockClear();
    KEYS.forEach((key) => objects.add(key));
    await dataSource.query(`DELETE FROM storage_pending_deletions WHERE storage_key LIKE 'test-reclaimer/%'`);
  });

  afterAll(async () => {
    await dataSource.query(`DELETE FROM storage_pending_deletions WHERE storage_key LIKE 'test-reclaimer/%'`);
    await dataSource.destroy();
  });

  const pending = () =>
    dataSource.getRepository(StoragePendingDeletion).find({ where: KEYS.map((storageKey) => ({ storageKey })), order: { storageKey: 'ASC' } });

  it('deletes what it is given, and records nothing when the store accepts', async () => {
    await reclaimer.release(KEYS, 'test.released');
    expect([...objects]).toEqual([]);
    expect(await pending()).toEqual([]);
  });

  it('does not throw when the store refuses: it records each object once, to be retried later', async () => {
    refusing = true;
    await expect(reclaimer.release([...KEYS, KEYS[0]], 'test.released')).resolves.toBeUndefined();
    await reclaimer.release([KEYS[0]], 'test.released_again');
    const rows = await pending();
    expect(rows.map((row) => [row.storageKey, row.reason, row.attempts])).toEqual([
      [KEYS[0], 'test.released', 1],
      [KEYS[1], 'test.released', 1],
    ]);
    expect(rows[0].lastError).toBe('store unavailable');
    expect(rows[0].nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    expect(objects.size).toBe(2);
  });

  it('sweeps what is due: deleted ones leave the backlog, refused ones wait longer', async () => {
    refusing = true;
    await reclaimer.release(KEYS, 'test.released');
    await dataSource.query(`UPDATE storage_pending_deletions SET next_attempt_at = now() - interval '1 minute' WHERE storage_key = $1`, [KEYS[0]]);

    // Still refused: the due one is tried, counted, and pushed back; the other is not yet due.
    await reclaimer.sweep();
    expect(storage.delete.mock.calls.filter(([key]) => key === KEYS[1])).toHaveLength(1);
    const [first] = await pending();
    expect(first.attempts).toBe(2);
    expect(first.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + backoffMs(1));

    // Accepted now: it is deleted and leaves the backlog.
    refusing = false;
    await dataSource.query(`UPDATE storage_pending_deletions SET next_attempt_at = now() - interval '1 minute' WHERE storage_key = $1`, [KEYS[0]]);
    await reclaimer.sweep();
    expect(objects.has(KEYS[0])).toBe(false);
    expect((await pending()).map((row) => row.storageKey)).toEqual([KEYS[1]]);
  });

  it('waits a minute, doubling, and never more than a day', () => {
    expect(backoffMs(1)).toBe(60_000);
    expect(backoffMs(2)).toBe(120_000);
    expect(backoffMs(30)).toBe(24 * 60 * 60 * 1000);
  });
});
