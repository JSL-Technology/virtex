import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { cursorPage } from '../../common/public-api/cursor-page';
import { Customer } from '../entities/customer.entity';

/**
 * A program walks a list to the end and has each record once (audit 2026-12-18, R-16). The records
 * a company imports are created in one statement, at one instant: the position of a page is the
 * instant and the id, with the microseconds the database keeps and a `Date` drops.
 */
describeWithDb('cursorPage, over customers', () => {
  let db: AppRoleHarness;
  let organizationId: string;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'Cursor');
    // Five at one instant, and four that differ from it only in microseconds.
    await db.admin.query(
      `INSERT INTO "customers" ("organization_id", "companyName", "created_at")
       SELECT $1, 'Cliente ' || n, CASE WHEN n <= 5 THEN '2026-05-04 10:00:00.123456'::timestamp ELSE '2026-05-04 10:00:00.123456'::timestamp + n * interval '1 microsecond' END
         FROM generate_series(1, 9) n`,
      [organizationId],
    );
  });

  afterAll(async () => {
    await db?.admin.query(`DELETE FROM "customers" WHERE "organization_id" = $1`, [organizationId]);
    await dropTestOrganization(db.admin, organizationId);
  });

  const page = (cursor: string | undefined, limit: number) =>
    cursorPage(db.admin.getRepository(Customer).createQueryBuilder('customer').where('customer.organizationId = :organizationId', { organizationId }), { cursor, limit });

  async function walk(limit: number): Promise<string[]> {
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let turn = 0; turn < 20; turn++) {
      const { items, nextCursor } = await page(cursor, limit);
      seen.push(...items.map((customer) => customer.id));
      if (!nextCursor) return seen;
      cursor = nextCursor;
    }
    throw new Error('The list never ends.');
  }

  it.each([1, 2, 3, 4, 9, 50])('gives every record once, newest first, %i at a time', async (limit) => {
    const expected = await db.admin.query(`SELECT "id" FROM "customers" WHERE "organization_id" = $1 ORDER BY "created_at" DESC, "id" DESC`, [organizationId]);
    await expect(walk(limit)).resolves.toEqual(expected.map(({ id }: { id: string }) => id));
  });

  it('says there is no next page when the last one is exactly full', () =>
    db.asTenant(organizationId, async () => {
      await expect(page(undefined, 9)).resolves.toMatchObject({ nextCursor: null });
    }));

  it('neither repeats nor skips when something is created half way', () =>
    db.asTenant(organizationId, async () => {
      const first = await page(undefined, 4);
      const [{ id }] = await db.admin.query(`INSERT INTO "customers" ("organization_id", "companyName") VALUES ($1, 'Llegó después') RETURNING "id"`, [organizationId]);
      const rest = await page(first.nextCursor ?? undefined, 50);
      await db.admin.query(`DELETE FROM "customers" WHERE "id" = $1`, [id]);
      const seen = [...first.items, ...rest.items].map((customer) => customer.id);
      expect(seen).toHaveLength(9);
      expect(new Set(seen).size).toBe(9);
      expect(seen).not.toContain(id);
    }));

  it.each([
    ['words', 'abc'],
    ['an instant without an id', Buffer.from('2026-05-04 10:00:00|').toString('base64url')],
    ['a day that does not exist', Buffer.from(`2026-02-31 10:00:00|${'0'.repeat(8)}-0000-0000-0000-000000000000`).toString('base64url')],
    ['something to run', Buffer.from(`2026-05-04 10:00:00' OR 1=1 --|${'0'.repeat(8)}-0000-0000-0000-000000000000`).toString('base64url')],
  ])('refuses a cursor it did not give: %s', async (_what, cursor) => {
    await expect(page(cursor, 5)).rejects.toMatchObject({ status: 400, messageKey: 'common.invalid_cursor' });
  });

  afterAll(() => db?.close());
});
