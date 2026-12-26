import { Organization } from '../../organizations/entities/organization.entity';
import { NumberSeriesService } from './number-series.service';
import { numberSeriesFor } from './number-series.testing';
import {
  AppRoleHarness,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import type { EntityManager } from 'typeorm';

/**
 * The previous version numbers from the same counters as this one (1790140100000-NumberSeries).
 *
 * Going back to the previous image is how a bad release is undone, and a rolling deploy runs both
 * versions at once. That version numbers through `document_sequences` and `journal_entry_sequences`;
 * here those are views over `number_series_counters`. What this suite holds the database to: whichever
 * version takes the next number of a series, it is the next one, exactly once.
 *
 * The statements are the previous version's own, as it sends them (`git show de0f62de:` of
 * `shared/numbering/document-numbers.ts` and `shared/document-sequences/document-sequences.service.ts`,
 * through TypeORM). `verify:previous-version` runs that version itself over this schema; this suite
 * runs the interleavings it cannot: both versions on one series, and both at once.
 */
describeWithDb('the previous version numbering beside this one', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let series: NumberSeriesService;
  const organizations: string[] = [];

  const newOrganization = async (): Promise<string> => {
    const repo = db.admin.getRepository(Organization);
    const org = await repo.save(
      repo.create({
        legalName: `Previous numbering ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timezone: 'America/Santo_Domingo',
        booksLanguage: 'es',
      } as Partial<Organization>),
    );
    organizations.push(org.id);
    return org.id;
  };

  /** This version takes a number, in a unit of work of its own (a request of its own). */
  const allocate = (organizationId: string, ...rest: Parameters<NumberSeriesService['allocate']> extends [unknown, unknown, ...infer R] ? R : never) =>
    db.asTenant(organizationId, (manager) => manager.transaction((tx) => series.allocate(tx, organizationId, ...rest)));

  /** `allocateDocumentNumber` of the previous version: one INSERT … ON CONFLICT … RETURNING. */
  const previousAllocate = async (manager: EntityManager, organizationId: string, scopeId: string, prefix: string, year: number) => {
    const [row] = await manager.query<{ last_number: string | number }[]>(
      `INSERT INTO "journal_entry_sequences"
         ("organization_id", "journal_id", "year", "last_number")
       VALUES ($1, $2, $3, 1)
       ON CONFLICT ("organization_id", "journal_id", "year") DO UPDATE
         SET "last_number" = "journal_entry_sequences"."last_number" + 1
       RETURNING "last_number"`,
      [organizationId, scopeId, year],
    );
    return `${prefix}-${year}-${String(row.last_number).padStart(6, '0')}`;
  };
  const previousAllocateAlone = (organizationId: string, scopeId: string, prefix: string, year: number) =>
    db.asTenant(organizationId, (manager) => manager.transaction((tx) => previousAllocate(tx, organizationId, scopeId, prefix, year)));

  /**
   * `DocumentSequencesService.getNextNumber` of the previous version: the row locked, its number
   * read, then saved one further on — the statements TypeORM sends for it.
   */
  const previousNextNumber = (organizationId: string, type: string) =>
    db.asTenant(organizationId, (manager) =>
      manager.transaction(async (tx) => {
        const [sequence] = await tx.query<{ seq_id: string; seq_prefix: string; seq_nextNumber: string }[]>(
          `SELECT "seq"."id" AS "seq_id", "seq"."prefix" AS "seq_prefix", "seq"."nextNumber" AS "seq_nextNumber"
             FROM "document_sequences" "seq"
            WHERE "seq"."organization_id" = $1 AND "seq"."type" = $2
              FOR UPDATE`,
          [organizationId, type],
        );
        if (!sequence) throw new Error(`no sequence ${type}`);
        await tx.query(`SELECT "id", "nextNumber" FROM "document_sequences" WHERE "id" IN ($1)`, [sequence.seq_id]);
        await tx.query(`UPDATE "document_sequences" SET "nextNumber" = $1 WHERE "id" IN ($2)`, [
          Number(sequence.seq_nextNumber) + 1,
          sequence.seq_id,
        ]);
        return `${sequence.seq_prefix}${String(sequence.seq_nextNumber).padStart(8, '0')}`;
      }),
    );

  beforeAll(async () => {
    db = await openAppRoleHarness();
    series = numberSeriesFor(db.uow);
  });

  afterAll(async () => {
    if (db) await deleteTestOrganizations(db.admin, ...organizations);
    await db?.close();
  });

  describe('sales documents (document_sequences)', () => {
    it('continues one counter, whichever version takes the next number', async () => {
      const org = await newOrganization();
      await db.asTenant(org, (uow) => uow.transaction((tx) => series.provision(tx, org, 'es')));

      expect(await allocate(org, 'CUSTOMER_INVOICE')).toBe('FAC-00000001');
      expect(await previousNextNumber(org, 'CUSTOMER_INVOICE')).toBe('FAC-00000002');
      expect(await allocate(org, 'CUSTOMER_INVOICE')).toBe('FAC-00000003');
      expect(await previousNextNumber(org, 'CUSTOMER_INVOICE')).toBe('FAC-00000004');
      // Each type keeps its own counter.
      expect(await previousNextNumber(org, 'QUOTE')).toBe('COT-00000001');
    });

    it('shows a series this version provisioned before it numbered anything', async () => {
      const org = await newOrganization();
      await db.asTenant(org, (uow) => uow.transaction((tx) => series.provision(tx, org, 'es')));

      const rows = await db.asTenant(org, (m) =>
        m.query<{ type: string; nextNumber: string }[]>(`SELECT "type", "nextNumber" FROM "document_sequences" ORDER BY "type"::text`),
      );
      expect(rows.map((r) => [r.type, Number(r.nextNumber)])).toEqual([
        ['CREDIT_NOTE', 1],
        ['CUSTOMER_INVOICE', 1],
        ['DEBIT_NOTE', 1],
        ['QUOTE', 1],
      ]);
    });

    it('provisions a company the way that version does, into the series this version numbers', async () => {
      const org = await newOrganization();
      const inserted = await db.asTenant(org, (m) =>
        m.query<{ id: string; nextNumber: string; isElectronic: boolean }[]>(
          `INSERT INTO "document_sequences"("id", "organization_id", "type", "prefix", "nextNumber", "isElectronic")
           VALUES (DEFAULT, $1, 'CUSTOMER_INVOICE', 'F-', 1, DEFAULT), (DEFAULT, $1, 'VENDOR_BILL', 'FP-', 1, DEFAULT)
           RETURNING "id", "nextNumber", "isElectronic"`,
          [org],
        ),
      );
      expect(inserted).toHaveLength(2);
      expect(inserted.every((row) => row.id && Number(row.nextNumber) === 1 && row.isElectronic === false)).toBe(true);

      expect(await allocate(org, 'CUSTOMER_INVOICE')).toBe('F-00000001');
      expect(await previousNextNumber(org, 'CUSTOMER_INVOICE')).toBe('F-00000002');
      // A type that version provisions and never reads is not made a series of this one.
      const kinds = await db.asTenant(org, (m) => m.query<{ document_type: string }[]>(`SELECT "document_type" FROM "number_series"`));
      expect(kinds.map((k) => k.document_type)).toEqual(['CUSTOMER_INVOICE']);
    });

    it('takes a new prefix or a later next number from that version, and never a number already given', async () => {
      const org = await newOrganization();
      await db.asTenant(org, (uow) => uow.transaction((tx) => series.provision(tx, org, 'es')));
      await allocate(org, 'CUSTOMER_INVOICE');

      await db.asTenant(org, (m) =>
        m.query(`UPDATE "document_sequences" SET "prefix" = 'A-', "nextNumber" = 100 WHERE "organization_id" = $1 AND "type" = 'CUSTOMER_INVOICE'`, [org]),
      );
      expect(await allocate(org, 'CUSTOMER_INVOICE')).toBe('A-00000100');

      await expect(
        db.asTenant(org, (m) =>
          m.query(`UPDATE "document_sequences" SET "nextNumber" = 50 WHERE "organization_id" = $1 AND "type" = 'CUSTOMER_INVOICE'`, [org]),
        ),
      ).rejects.toMatchObject({ driverError: { code: '23514' } });
      await expect(
        db.asTenant(org, (m) => m.query(`DELETE FROM "document_sequences" WHERE "organization_id" = $1`, [org])),
      ).rejects.toThrow();
      expect(await allocate(org, 'CUSTOMER_INVOICE')).toBe('A-00000101');
    });

    it('refuses a number read before this version moved the counter on, instead of giving it twice', async () => {
      const org = await newOrganization();
      await db.asTenant(org, (uow) => uow.transaction((tx) => series.provision(tx, org, 'es')));

      // A read without the lock, as no caller of that version does — and the one way it could repeat
      // a number: this version moves on in between, and the stale write would take the counter back.
      const [stale] = await db.asTenant(org, (m) =>
        m.query<{ id: string; nextNumber: string }[]>(`SELECT "id", "nextNumber" FROM "document_sequences" WHERE "type" = 'CUSTOMER_INVOICE'`),
      );
      await allocate(org, 'CUSTOMER_INVOICE');
      await allocate(org, 'CUSTOMER_INVOICE');
      await expect(
        db.asTenant(org, (m) =>
          m.query(`UPDATE "document_sequences" SET "nextNumber" = $1 WHERE "id" IN ($2)`, [Number(stale.nextNumber) + 1, stale.id]),
        ),
      ).rejects.toMatchObject({ driverError: { code: '23514' } });
      expect(await allocate(org, 'CUSTOMER_INVOICE')).toBe('FAC-00000003');
    });
  });

  describe('every other document and journal entries (journal_entry_sequences)', () => {
    const PURCHASE_ORDER_SCOPE = '00000000-0000-4000-8000-000000000003';

    it('continues one counter per year, whichever version takes the next number', async () => {
      const org = await newOrganization();

      expect(await allocate(org, 'PURCHASE_ORDER', { year: 2026 })).toBe('PO-2026-000001');
      expect(await previousAllocateAlone(org, PURCHASE_ORDER_SCOPE, 'PO', 2026)).toBe('PO-2026-000002');
      expect(await allocate(org, 'PURCHASE_ORDER', { year: 2026 })).toBe('PO-2026-000003');
      // A year that version opens is the year this version continues.
      expect(await previousAllocateAlone(org, PURCHASE_ORDER_SCOPE, 'PO', 2027)).toBe('PO-2027-000001');
      expect(await allocate(org, 'PURCHASE_ORDER', { year: 2027 })).toBe('PO-2027-000002');
    });

    it("numbers a journal's entries from the journal's series, created from the journal when that version starts it", async () => {
      const org = await newOrganization();
      const [journal] = await db.asTenant(org, (m) =>
        m.query<{ id: string }[]>(
          `INSERT INTO "journals" ("organization_id", "name", "code", "type") VALUES ($1, 'Ventas', 'VEN', 'SALES') RETURNING "id"`,
          [org],
        ),
      );

      expect(await previousAllocateAlone(org, journal.id, 'VEN', 2026)).toBe('VEN-2026-000001');
      expect(await allocate(org, 'JOURNAL_ENTRY', { year: 2026, scope: { id: journal.id, label: 'VEN' } })).toBe('VEN-2026-000002');

      const [created] = await db.asTenant(org, (m) =>
        m.query<{ prefix: string; scope_label: string; reset_policy: string }[]>(
          `SELECT "prefix", "scope_label", "reset_policy" FROM "number_series" WHERE "scope_id" = $1`,
          [journal.id],
        ),
      );
      expect(created).toEqual({ prefix: 'VEN', scope_label: 'VEN', reset_policy: 'YEARLY' });
    });

    it('refuses to number under a journal the company does not have', async () => {
      const org = await newOrganization();
      await expect(previousAllocateAlone(org, '6f1c3a52-0000-4000-8000-0000000000ff', 'X', 2026)).rejects.toMatchObject({
        driverError: { code: '23503' },
      });
    });

    it("shows a company only its own counters, through that version's tables too", async () => {
      const mine = await newOrganization();
      const theirs = await newOrganization();
      await allocate(theirs, 'PURCHASE_ORDER', { year: 2026 });
      await db.asTenant(theirs, (uow) => uow.transaction((tx) => series.provision(tx, theirs, 'es')));

      const seen = await db.asTenant(mine, async (m) => ({
        journal: await m.query(`SELECT * FROM "journal_entry_sequences"`),
        documents: await m.query(`SELECT * FROM "document_sequences"`),
      }));
      expect(seen).toEqual({ journal: [], documents: [] });
      // And it cannot number into another company's series by naming it.
      await expect(
        db.asTenant(mine, (m) => m.transaction((tx) => previousAllocate(tx, theirs, PURCHASE_ORDER_SCOPE, 'PO', 2026))),
      ).rejects.toThrow(/row-level security/);
    });

    it('gives the first number of a year once when both versions take it at the same moment', async () => {
      const org = await newOrganization();
      await allocate(org, 'PURCHASE_ORDER', { year: 2026 });

      // Each pair is the first insert of a counter, one through each version's arbiter index. Without
      // the lock the first insert of a key takes, some pairs fail with a unique violation on the index
      // their statement does not arbitrate, instead of taking the next number: measured, 48 of 300
      // pairs on two bare connections, 3 of these 150.
      const outcomes = new Map<string, number>();
      for (let year = 3000; year < 3150; year++) {
        const pair = await Promise.allSettled([
          previousAllocateAlone(org, PURCHASE_ORDER_SCOPE, 'PO', year),
          allocate(org, 'PURCHASE_ORDER', { year }),
        ]);
        const key = pair
          .map((r) => (r.status === 'fulfilled' ? r.value.slice(-1) : `error ${(r.reason as { driverError?: { code?: string } }).driverError?.code}`))
          .sort()
          .join(',');
        outcomes.set(key, (outcomes.get(key) ?? 0) + 1);
      }
      expect(Object.fromEntries(outcomes)).toEqual({ '1,2': 150 });
    });
  });
});
