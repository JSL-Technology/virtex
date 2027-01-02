import { NumberSeries } from './entities/number-series.entity';
import { NumberSeriesCounter } from './entities/number-series-counter.entity';
import { NumberSeriesService } from './number-series.service';
import { numberSeriesFor } from './number-series.testing';
import { organizationClockForTests } from '../../common/database/testing/organization-clock';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';

/**
 * The one numbering mechanism every document goes through (ARQ-04).
 *
 * What it owes the books: consecutive numbers with no holes and no repeats under any interleaving,
 * a number given back when the document that took it is rolled back, each company and each journal
 * counting on its own, and a configuration that can be changed without ever reissuing a number.
 */
describeWithDb('NumberSeriesService', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let series: NumberSeriesService;
  let organizationId: string;

  // Every company the suite creates, deleted before it closes: it created one or more per test and
  // deleted none (147 «Numbering» in virtex_test, F-31). From the suites' one factory: written here
  // by hand, without a market, they stopped every test once the country became required (L-9).
  const created: string[] = [];
  const newOrganization = async (booksLanguage: 'es' | 'en' | 'pt' = 'es'): Promise<string> => {
    const id = await createTestOrganization(db.admin, 'Numbering', { booksLanguage });
    created.push(id);
    return id;
  };

  // Each number is taken in a unit of work of the company it belongs to — a connection of its own,
  // as each document issued is a request of its own.
  const allocate = (...args: Parameters<NumberSeriesService['allocate']> extends [unknown, ...infer R] ? R : never) =>
    db.asTenant(args[0], (manager) => manager.transaction((tx) => series.allocate(tx, ...args)));

  beforeAll(async () => {
    db = await openAppRoleHarness();
    series = numberSeriesFor(db.uow);
  });

  afterAll(async () => {
    await deleteTestOrganizations(db?.admin, ...created);
    await db?.close();
  });

  beforeEach(async () => {
    organizationId = await newOrganization();
  });

  describe('the formats documents already carried', () => {
    it('numbers sales documents with the books language prefix and eight digits, never restarting', () =>
      db.asTenant(organizationId, async () => {
        const english = await newOrganization('en');
        await db.asTenant(english, (uow) => uow.transaction((tx) => series.provision(tx, english, 'en')));

        expect(await allocate(english, 'CUSTOMER_INVOICE', { year: 2026 })).toBe('INV-00000001');
        expect(await allocate(english, 'CUSTOMER_INVOICE', { year: 2027 })).toBe('INV-00000002');
        expect(await allocate(english, 'QUOTE')).toBe('QT-00000001');
      }));

    it('numbers the other documents per year, as PREFIX-YEAR-000001, and restarts each year', () =>
      db.asTenant(organizationId, async () => {
        expect(await allocate(organizationId, 'PURCHASE_ORDER', { year: 2026 })).toBe('PO-2026-000001');
        expect(await allocate(organizationId, 'PURCHASE_ORDER', { year: 2026 })).toBe('PO-2026-000002');
        expect(await allocate(organizationId, 'PURCHASE_ORDER', { year: 2027 })).toBe('PO-2027-000001');
        // The earlier year keeps its own count: a late document of 2026 continues it.
        expect(await allocate(organizationId, 'PURCHASE_ORDER', { year: 2026 })).toBe('PO-2026-000003');
      }));

    it("numbers each journal on its own, with the journal's code", () =>
      db.asTenant(organizationId, async () => {
        const sales = { id: '6f1c3a52-0000-4000-8000-000000000001', label: 'VEN' };
        const general = { id: '6f1c3a52-0000-4000-8000-000000000002', label: 'GEN' };

        expect(await allocate(organizationId, 'JOURNAL_ENTRY', { year: 2026, scope: sales })).toBe('VEN-2026-000001');
        expect(await allocate(organizationId, 'JOURNAL_ENTRY', { year: 2026, scope: general })).toBe('GEN-2026-000001');
        expect(await allocate(organizationId, 'JOURNAL_ENTRY', { year: 2026, scope: sales })).toBe('VEN-2026-000002');
      }));
  });

  describe('fails closed', () => {
    it('refuses a sales document whose series the company was never given, rather than inventing one', () =>
      db.asTenant(organizationId, async () => {
        await expect(allocate(organizationId, 'CUSTOMER_INVOICE')).rejects.toMatchObject({
          messageKey: 'shared.no_active_document_sequence_found_type',
        });
        expect(await db.uow.getRepository(NumberSeries).countBy({ organizationId, type: 'CUSTOMER_INVOICE' })).toBe(0);
      }));

    it('refuses a journal entry without the journal it is numbered in', () =>
      db.asTenant(organizationId, async () => {
        await expect(allocate(organizationId, 'JOURNAL_ENTRY', { year: 2026 })).rejects.toMatchObject({
          messageKey: 'shared.no_active_document_sequence_found_type',
        });
      }));
  });

  describe('no holes, no repeats', () => {
    it('gives the number back when the document that took it is rolled back', () =>
      db.asTenant(organizationId, async () => {
        expect(await allocate(organizationId, 'STOCK_TRANSFER', { year: 2026 })).toBe('TR-2026-000001');

        await expect(
          db.uow.transaction(async (manager) => {
            expect(await series.allocate(manager, organizationId, 'STOCK_TRANSFER', { year: 2026 })).toBe('TR-2026-000002');
            throw new Error('the transfer failed after it was numbered');
          }),
        ).rejects.toThrow('the transfer failed');

        // Not 000003: a hole is what an auditor reads as a deleted document.
        expect(await allocate(organizationId, 'STOCK_TRANSFER', { year: 2026 })).toBe('TR-2026-000002');
      }));

    it('hands out every number exactly once to documents issued at the same time', () =>
      db.asTenant(organizationId, async () => {
        const issued = await Promise.all(
          Array.from({ length: 12 }, () => allocate(organizationId, 'GOODS_RECEIPT', { year: 2026 })),
        );
        const expected = Array.from({ length: 12 }, (_, i) => `GR-2026-${String(i + 1).padStart(6, '0')}`);
        expect([...issued].sort()).toEqual(expected);
      }));

    it("keeps each company's numbers its own", () =>
      db.asTenant(organizationId, async () => {
        const other = await newOrganization();
        expect(await allocate(organizationId, 'VENDOR_PAYMENT', { year: 2026 })).toBe('PAY-2026-000001');
        expect(await allocate(organizationId, 'VENDOR_PAYMENT', { year: 2026 })).toBe('PAY-2026-000002');
        expect(await allocate(other, 'VENDOR_PAYMENT', { year: 2026 })).toBe('PAY-2026-000001');
      }));
  });

  describe('configured in Settings', () => {
    const seriesOf = async (type: NumberSeries['type']) => {
      const views = await series.list(organizationId);
      const view = views.find((v) => v.type === type);
      if (!view) throw new Error(`no ${type} series`);
      return view;
    };

    it("lists the company's series in the catalogue's order, each with the number it issues next", () =>
      db.asTenant(organizationId, async () => {
        await db.uow.transaction((manager) => series.provision(manager, organizationId, 'es'));
        await allocate(organizationId, 'CUSTOMER_INVOICE');
        await allocate(organizationId, 'PURCHASE_ORDER');

        const views = await series.list(organizationId);
        expect(views.map((v) => v.type).slice(0, 4)).toEqual(['CUSTOMER_INVOICE', 'QUOTE', 'CREDIT_NOTE', 'DEBIT_NOTE']);
        expect(views.find((v) => v.type === 'CUSTOMER_INVOICE')).toMatchObject({ nextNumber: 2, nextFormatted: 'FAC-00000002', period: 0 });
        expect(views.find((v) => v.type === 'PURCHASE_ORDER')).toMatchObject({ nextNumber: 2, reset: 'YEARLY' });
      }));

    it('takes a new prefix and format, and documents are numbered with them from then on', () =>
      db.asTenant(organizationId, async () => {
        await allocate(organizationId, 'PURCHASE_ORDER', { year: 2026 });
        const { id } = await seriesOf('PURCHASE_ORDER');

        const view = await series.update(organizationId, id, { prefix: 'OC', pattern: '{prefix}/{year}/{number:4}' });

        expect(view).toMatchObject({ prefix: 'OC', pattern: '{prefix}/{year}/{number:4}' });
        expect(await allocate(organizationId, 'PURCHASE_ORDER', { year: 2026 })).toBe('OC/2026/0002');
      }));

    it('moves the next number forward, and the next document takes it', () =>
      db.asTenant(organizationId, async () => {
        await allocate(organizationId, 'INVENTORY_ADJUSTMENT', { year: 2026 });
        const { id, period } = await seriesOf('INVENTORY_ADJUSTMENT');

        await series.update(organizationId, id, { nextNumber: 500 });

        expect(await allocate(organizationId, 'INVENTORY_ADJUSTMENT', { year: period })).toBe(`AJ-${period}-000500`);
      }));

    it('refuses to move the next number back: those numbers may already be on documents', () =>
      db.asTenant(organizationId, async () => {
        // The company's year: moving the next number is about the current counter, which is the
        // company's year on its own calendar, not the server's (F-45).
        const year = Number((await organizationClockForTests().today(db.admin.manager, organizationId)).slice(0, 4));
        for (let i = 0; i < 3; i++) await allocate(organizationId, 'FIXED_ASSET', { year });
        const { id } = await seriesOf('FIXED_ASSET');

        await expect(series.update(organizationId, id, { nextNumber: 2 })).rejects.toMatchObject({
          messageKey: 'shared.document_sequence_cannot_go_back',
        });
        expect(await allocate(organizationId, 'FIXED_ASSET', { year })).toBe(`AF-${year}-000004`);
      }));

    /**
     * F-18. Settings locks the series and then opens this year's counter; a document opens the same
     * counter and then, through its key, waits on the series. Settings paused between the two —here,
     * by holding the audit of its change— used to find no counter, insert one behind the document's
     * and wait on it: each waited on the other, and PostgreSQL ended one (40P01).
     */
    it("moves the next number while the year's first document is numbered, whichever locks first", async () => {
      await allocate(organizationId, 'PURCHASE_ORDER', { year: 2020 });
      const { id, period } = await db.asTenant(organizationId, () => seriesOf('PURCHASE_ORDER'));
      expect(period).toBeGreaterThan(2020);
      const waitingOn = async (statement: string) =>
        (
          await db.admin.query(
            `SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE $1`,
            [`${statement}%`],
          )
        )[0].n > 0;
      const until = async (reached: () => Promise<boolean> | boolean, what: string) => {
        for (let tries = 0; !(await reached()); tries++) {
          if (tries > 400) throw new Error(`never: ${what}`);
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
      };

      const audit = db.admin.createQueryRunner();
      await audit.connect();
      await audit.startTransaction();
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      try {
        await audit.query(`LOCK TABLE audit.row_changes IN SHARE MODE`);
        // Settings has locked the series; its change waits to be audited.
        const setting = db.asTenant(organizationId, () => series.update(organizationId, id, { prefix: 'OC', nextNumber: 50 }));
        await until(() => waitingOn('UPDATE "number_series" SET'), 'the setting waits with the series locked');
        // A document opens this year's counter, and keeps its transaction open.
        let numbered = false;
        const document = db.asTenant(organizationId, (manager) =>
          manager.transaction(async (tx) => {
            const number = await series.allocate(tx, organizationId, 'PURCHASE_ORDER', { year: period });
            numbered = true;
            await held;
            return number;
          }),
        );
        await until(() => waitingOn('INSERT INTO "number_series_counters"'), "the document's counter is in flight");
        await audit.rollbackTransaction();
        const outcome = Promise.allSettled([document, setting]);
        await Promise.race([until(() => numbered, 'the document numbered'), outcome]);
        release();

        const [numberedDocument, moved] = await outcome;
        expect(numberedDocument).toEqual({ status: 'fulfilled', value: `PO-${period}-000001` });
        expect(moved).toMatchObject({ status: 'fulfilled', value: { prefix: 'OC', nextNumber: 50 } });
        expect(await allocate(organizationId, 'PURCHASE_ORDER', { year: period })).toBe(`OC-${period}-000050`);
      } finally {
        release();
        if (audit.isTransactionActive) await audit.rollbackTransaction();
        await audit.release();
      }
    });

    it('refuses a yearly format without the year, which would repeat last year’s numbers', () =>
      db.asTenant(organizationId, async () => {
        await allocate(organizationId, 'PURCHASE_REQUISITION', { year: 2026 });
        const { id } = await seriesOf('PURCHASE_REQUISITION');

        for (const pattern of ['{prefix}-{number:6}', '{prefix}-{year}', 'REQ-{year}-{numero}']) {
          await expect(series.update(organizationId, id, { pattern })).rejects.toMatchObject({
            messageKey: 'shared.number_series_pattern_invalid',
          });
        }
        // Nothing of a refused change is kept, not even a valid prefix sent with it.
        await expect(series.update(organizationId, id, { prefix: 'RQ', pattern: '{prefix}' })).rejects.toBeDefined();
        expect(await allocate(organizationId, 'PURCHASE_REQUISITION', { year: 2026 })).toBe('REQ-2026-000002');
      }));

    it('refuses a prefix outside letters, digits, dash, slash and underscore', () =>
      db.asTenant(organizationId, async () => {
        await allocate(organizationId, 'PURCHASE_RFQ', { year: 2026 });
        const { id } = await seriesOf('PURCHASE_RFQ');

        await expect(series.update(organizationId, id, { prefix: 'R F Q' })).rejects.toMatchObject({
          messageKey: 'shared.document_sequence_prefix_format',
        });
      }));

    it("does not let one company reach another's series", () =>
      db.asTenant(organizationId, async () => {
        await allocate(organizationId, 'PURCHASE_AGREEMENT', { year: 2026 });
        const { id } = await seriesOf('PURCHASE_AGREEMENT');
        const intruder = await newOrganization();

        await expect(series.update(intruder, id, { nextNumber: 999 })).rejects.toMatchObject({
          messageKey: 'shared.number_series_not_found',
        });
        const counter = await db.uow.getRepository(NumberSeriesCounter).findOneByOrFail({ seriesId: id, period: 2026 });
        expect(counter.lastNumber).toBe('1');
      }));
  });
});
