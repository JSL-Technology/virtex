import { Column, DataSource, Entity, JoinColumn, ManyToOne, OneToMany, PrimaryGeneratedColumn } from 'typeorm';
import { lockRow } from './row-lock';

/**
 * Against Postgres, because the failure this guards is Postgres's: `FOR UPDATE` is refused on the
 * nullable side of an outer join, and an entity with an eager relation is joined in unless told
 * not to be. A mocked manager cannot see that — it is how a lock on invoices (eager lines) shipped
 * failing every draft edit with a 500.
 *
 * The entities are this test's own, in tables it creates and drops: the platform does not reach
 * into a business module, not even to test itself.
 */
@Entity('zz_lockrow_parent')
class LockParent {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ type: 'text' }) name!: string;
  @OneToMany(() => LockChild, (child) => child.parent, { eager: true })
  children?: LockChild[];
}

@Entity('zz_lockrow_child')
class LockChild {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'parent_id', type: 'uuid' }) parentId!: string;
  @ManyToOne(() => LockParent, (parent) => parent.children)
  @JoinColumn({ name: 'parent_id' })
  parent?: LockParent;
}

@Entity('zz_lockrow_parent')
class LockPlain {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ type: 'text' }) name!: string;
}

describe('lockRow, on Postgres', () => {
  let dataSource: DataSource;
  let parentId: string;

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
      entities: [LockParent, LockChild, LockPlain],
    });
    await dataSource.initialize();
    await dataSource.query(`CREATE TABLE IF NOT EXISTS zz_lockrow_parent (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL)`);
    await dataSource.query(
      `CREATE TABLE IF NOT EXISTS zz_lockrow_child (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), parent_id uuid NOT NULL REFERENCES zz_lockrow_parent(id) ON DELETE CASCADE)`,
    );
    const [row] = await dataSource.query(`INSERT INTO zz_lockrow_parent (name) VALUES ('p') RETURNING id`);
    parentId = row.id;
  });

  afterAll(async () => {
    await dataSource?.query('DROP TABLE IF EXISTS zz_lockrow_child, zz_lockrow_parent');
    await dataSource?.destroy();
  });

  it.each([
    ['an entity with an eager relation', LockParent, true],
    ['an entity without one', LockPlain, false],
  ] as const)('locks %s', async (_label, target, eager) => {
    expect(dataSource.getMetadata(target).relations.some((r) => r.isEager)).toBe(eager);
    await dataSource.transaction(async (manager) => {
      await expect(lockRow(manager, target, { id: parentId })).resolves.toBe(true);
      await expect(lockRow(manager, target, { id: '00000000-0000-4000-8000-000000000000' })).resolves.toBe(false);
    });
  });

  it('makes a second transaction wait for the first', async () => {
    const order: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));

    const first = dataSource.transaction(async (manager) => {
      await lockRow(manager, LockParent, { id: parentId });
      order.push('first locked');
      await held;
      order.push('first done');
    });
    // Give the first transaction time to take the lock.
    await new Promise((resolve) => setTimeout(resolve, 100));
    const second = dataSource.transaction(async (manager) => {
      await lockRow(manager, LockParent, { id: parentId });
      order.push('second locked');
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(order).toEqual(['first locked']);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['first locked', 'first done', 'second locked']);
  });
});
