import { register } from 'prom-client';
import { AnalyticalReportingService } from './analytical-reporting.service';
import { AnalyticalReportingCron } from './analytical-reporting.cron';
import { AnalyticalQueryDto } from './dto/analytical-query.dto';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  deleteTestOrganizations,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';

/**
 * The analytical cube is a table with RLS that the database keeps current (AUDIT-003).
 *
 * Everything here runs against the migrated schema as `virtex_app`, because each guarantee is the
 * database's: that the triggers fire for the application role, that the role cannot write a fact,
 * that a policy — not a `WHERE` — keeps one company's cube from another, and that the rebuild and
 * drift functions refuse to run without a tenant. A mock would prove none of it.
 */
describeWithDb('analytical_ledger_facts', () => {
  let db: AppRoleHarness;
  let orgA: string;
  let orgB: string;
  const ledgerOf: Record<string, string> = {};
  const journalOf: Record<string, string> = {};
  let cashA: string;
  let salesA: string;
  let cashB: string;
  let salesB: string;
  let service: AnalyticalReportingService;

  const facts = (where = 'TRUE', params: unknown[] = []) =>
    db.admin.query(`SELECT * FROM analytical_ledger_facts WHERE ${where} ORDER BY debit DESC, credit DESC`, params);

  /**
   * An entry written by the APPLICATION ROLE in its tenant's unit of work: lines and valuations as
   * a draft, then posted with an UPDATE — the order the posting service uses, and the one that
   * proves the status trigger, not the insert, is what puts the entry in the cube.
   */
  const post = (
    org: string,
    debitAccount: string,
    creditAccount: string,
    amount: number,
    dimensions: Record<string, string> | null,
    status = 'Posted',
  ) =>
    db.asTenant(org, (manager) =>
      manager.transaction(async (m) => {
        const [entry] = await m.query(
          `INSERT INTO journal_entries (organization_id, ledger_id, journal_id, date, description, status)
           VALUES ($1, $2, $3, DATE '2026-03-15', 'QA analítica', 'Draft') RETURNING id`,
          [org, ledgerOf[org], journalOf[org]],
        );
        for (const [accountId, debit, credit] of [
          [debitAccount, amount, 0],
          [creditAccount, 0, amount],
        ] as const) {
          const [line] = await m.query(
            `INSERT INTO journal_entry_lines (journal_entry_id, account_id, debit, credit, dimensions)
             VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING id`,
            [entry.id, accountId, debit, credit, dimensions ? JSON.stringify(dimensions) : null],
          );
          await m.query(
            `INSERT INTO journal_entry_line_valuations (journal_entry_line_id, ledger_id, debit, credit) VALUES ($1, $2, $3, $4)`,
            [line.id, ledgerOf[org], debit, credit],
          );
        }
        if (status !== 'Draft') await m.query(`UPDATE journal_entries SET status = $2 WHERE id = $1`, [entry.id, status]);
        return entry.id as string;
      }),
    );

  const query = (org: string, dto: Partial<AnalyticalQueryDto>, page = 1, limit = 50) =>
    db.asTenant(org, () =>
      service.query(org, { ledgerId: ledgerOf[org], measures: ['debit', 'credit'], ...dto } as AnalyticalQueryDto, {
        page,
        limit,
      }),
    );

  beforeAll(async () => {
    db = await openAppRoleHarness();
    orgA = await createTestOrganization(db.admin, 'analytics-a');
    orgB = await createTestOrganization(db.admin, 'analytics-b');
    const one = async (sql: string, params: unknown[]) => (await db.admin.query(sql, params))[0].id as string;
    const account = async (org: string, code: string, name: string, type: string, category: string, nature: string) => {
      const id = await one(
        `INSERT INTO accounts (organization_id, code, name, type, category, nature, "isPostable", version, effective_from)
         VALUES ($1, $2, $3::jsonb, $4, $5, $6, true, 1, '2000-01-01') RETURNING id`,
        [org, code, JSON.stringify({ es: name }), type, category, nature],
      );
      await db.admin.query(`INSERT INTO account_segments (account_id, "order", value) VALUES ($1, 1, $2)`, [id, code]);
      return id;
    };
    for (const org of [orgA, orgB]) {
      ledgerOf[org] = await one(
        `INSERT INTO ledgers (organization_id, name, currency, is_default) VALUES ($1, 'Principal', 'DOP', true) RETURNING id`,
        [org],
      );
      journalOf[org] = await one(
        `INSERT INTO journals (organization_id, code, name, type) VALUES ($1, 'GENERAL', 'Diario general', 'GENERAL') RETURNING id`,
        [org],
      );
    }
    cashA = await account(orgA, '1101', 'Caja', 'ASSET', 'CURRENT_ASSET', 'DEBIT');
    salesA = await account(orgA, '4101', 'Ventas', 'REVENUE', 'OPERATING_REVENUE', 'CREDIT');
    cashB = await account(orgB, '1101', 'Caja', 'ASSET', 'CURRENT_ASSET', 'DEBIT');
    salesB = await account(orgB, '4101', 'Ventas', 'REVENUE', 'OPERATING_REVENUE', 'CREDIT');
    service = new AnalyticalReportingService(db.uow);
  });

  // Both in one call, then the data source once: the first of two `dropTestOrganization` calls
  // closed it, so the second deleted nothing and that company stayed, run after run (F-31).
  afterAll(async () => {
    await deleteTestOrganizations(db?.admin, orgA, orgB);
    await db?.close();
  });

  describe('the database keeps it current', () => {
    it('posting an entry puts its valued lines in the cube, in the same transaction, with the dimensions keyed as a query names them', async () => {
      const entryId = await post(orgA, cashA, salesA, 700, { 'Centro de Costo': 'Norte', Proyecto: 'P1' });

      const rows = await facts('journal_entry_id = $1', [entryId]);
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        organization_id: orgA,
        ledger_id: ledgerOf[orgA],
        account_id: cashA,
        account_code: '1101',
        account_name: { es: 'Caja' },
        account_type: 'ASSET',
        debit: '700.00',
        credit: '0.00',
        net_change: '700.00',
        year: 2026,
        month: 3,
        quarter: 1,
        dimensions: { centro_de_costo: 'Norte', proyecto: 'P1' },
      });
      expect(rows[1]).toMatchObject({ account_id: salesA, net_change: '-700.00' });
    });

    it('a draft is not in the cube', async () => {
      const entryId = await post(orgA, cashA, salesA, 55, null, 'Draft');
      expect(await facts('journal_entry_id = $1', [entryId])).toHaveLength(0);
    });

    it('renaming an account, or changing its code, reaches the facts already posted on it', async () => {
      const entryId = await post(orgA, cashA, salesA, 10, null);
      await db.asTenant(orgA, async (m) => {
        await m.query(`UPDATE accounts SET name = $2::jsonb WHERE id = $1`, [cashA, JSON.stringify({ es: 'Caja general' })]);
        await m.query(`UPDATE account_segments SET value = '1100' WHERE account_id = $1`, [cashA]);
      });

      const [row] = await facts('journal_entry_id = $1 AND account_id = $2', [entryId, cashA]);
      expect(row).toMatchObject({ account_name: { es: 'Caja general' }, account_code: '1100' });
      await db.asTenant(orgA, async (m) => {
        await m.query(`UPDATE accounts SET name = $2::jsonb WHERE id = $1`, [cashA, JSON.stringify({ es: 'Caja' })]);
        await m.query(`UPDATE account_segments SET value = '1101' WHERE account_id = $1`, [cashA]);
      });
    });

    it('a rolled-back posting leaves nothing behind', async () => {
      const before = (await facts('organization_id = $1', [orgA])).length;
      await expect(
        db.asTenant(orgA, (manager) =>
          manager.transaction(async (m) => {
            const [entry] = await m.query(
              `INSERT INTO journal_entries (organization_id, ledger_id, journal_id, date, description, status)
               VALUES ($1, $2, $3, $4, 'QA rollback', 'Draft') RETURNING id`,
              [orgA, ledgerOf[orgA], journalOf[orgA], await organizationToday(m, orgA)],
            );
            const [line] = await m.query(
              `INSERT INTO journal_entry_lines (journal_entry_id, account_id, debit, credit) VALUES ($1, $2, 5, 0) RETURNING id`,
              [entry.id, cashA],
            );
            await m.query(
              `INSERT INTO journal_entry_line_valuations (journal_entry_line_id, ledger_id, debit, credit) VALUES ($1, $2, 5, 0)`,
              [line.id, ledgerOf[orgA]],
            );
            await m.query(`UPDATE journal_entries SET status = 'Posted' WHERE id = $1`, [entry.id]);
            throw new Error('abort');
          }),
        ),
      ).rejects.toThrow('abort');
      expect(await facts('organization_id = $1', [orgA])).toHaveLength(before);
    });
  });

  describe('only the database writes it, and a policy bounds who reads it', () => {
    it('the application role can neither insert, update nor delete a fact', async () => {
      const [fact] = await facts('organization_id = $1', [orgA]);
      await db.asTenant(orgA, async (m) => {
        await expect(m.query(`UPDATE analytical_ledger_facts SET debit = 0 WHERE journal_entry_line_id = $1`, [fact.journal_entry_line_id])).rejects.toMatchObject({ code: '42501' });
      });
      await db.asTenant(orgA, async (m) => {
        await expect(m.query(`DELETE FROM analytical_ledger_facts WHERE organization_id = $1`, [orgA])).rejects.toMatchObject({ code: '42501' });
      });
      await db.asTenant(orgA, async (m) => {
        await expect(
          m.query(
            `INSERT INTO analytical_ledger_facts (journal_entry_line_id, ledger_id, journal_entry_id, organization_id, date, year, month, quarter, account_id, debit, credit, net_change)
             SELECT journal_entry_line_id, ledger_id, journal_entry_id, organization_id, date, year, month, quarter, account_id, 1, 0, 1
               FROM analytical_ledger_facts LIMIT 1`,
          ),
        ).rejects.toMatchObject({ code: '42501' });
      });
    });

    it('nor call the functions that write it', async () => {
      await db.asTenant(orgA, async (m) => {
        await expect(m.query(`SELECT analytics_refresh_entries(ARRAY[]::uuid[])`)).rejects.toMatchObject({ code: '42501' });
      });
    });

    it('a tenant reading the table with no WHERE sees its own facts only', async () => {
      await post(orgB, cashB, salesB, 999, { 'Centro de Costo': 'Norte' });
      const seen = await db.asTenant(orgB, (m) => m.query(`SELECT DISTINCT organization_id FROM analytical_ledger_facts`));
      expect(seen).toEqual([{ organization_id: orgB }]);
    });

    it('with no tenant context the application role reads nothing', async () => {
      expect(await db.uow.query(`SELECT count(*)::int AS n FROM analytical_ledger_facts`)).toEqual([{ n: 0 }]);
    });

    it('the table and its policy are the only way in: no view, materialized or not, reads the facts', async () => {
      // A view runs as its owner unless it says otherwise, and its owner is not bound by row security.
      const views = await db.uow.query(
        `SELECT v.relname AS "view"
           FROM pg_depend d
           JOIN pg_rewrite r ON r.oid = d.objid
           JOIN pg_class v ON v.oid = r.ev_class
          WHERE d.classid = 'pg_rewrite'::regclass AND d.refobjid = 'analytical_ledger_facts'::regclass
            AND v.oid <> 'analytical_ledger_facts'::regclass`,
      );
      expect(views).toEqual([]);
    });
  });

  describe('querying', () => {
    beforeAll(async () => {
      await post(orgA, cashA, salesA, 300, { 'Centro de Costo': 'Sur', Proyecto: 'P1' });
      await post(orgA, cashA, salesA, 100, { 'Centro de Costo': 'Sur', Proyecto: 'P2' });
    });

    it('groups by several dimensions at once, and counts the groups', async () => {
      const result = await query(orgA, {
        measures: ['debit'],
        dimensions: ['centro_de_costo', 'proyecto'],
        filters: [{ field: 'account_id', operator: 'eq', value: cashA }],
      });
      expect(result.data).toEqual([
        { centro_de_costo: 'Norte', proyecto: 'P1', debit: '700.00' },
        { centro_de_costo: 'Sur', proyecto: 'P1', debit: '300.00' },
        { centro_de_costo: 'Sur', proyecto: 'P2', debit: '100.00' },
        { centro_de_costo: null, proyecto: null, debit: '10.00' },
      ]);
      expect(result.meta.totalItems).toBe(4);
    });

    it('pages over groups, and the total is still the number of groups', async () => {
      const result = await query(orgA, { measures: ['net_change'], dimensions: ['centro_de_costo'] }, 1, 1);
      expect(result.data).toHaveLength(1);
      expect(result.meta).toMatchObject({ totalItems: 3, totalPages: 3 });
    });

    it('filters on a dimension by equality, inequality and membership', async () => {
      const eq = await query(orgA, {
        dimensions: ['account_code'],
        filters: [{ field: 'Centro de Costo', operator: 'eq', value: 'Sur' }],
      });
      expect(eq.data).toEqual([
        { account_code: '1101', debit: '400.00', credit: '0.00' },
        { account_code: '4101', debit: '0.00', credit: '400.00' },
      ]);

      const neq = await query(orgA, {
        measures: ['debit'],
        filters: [
          { field: 'centro_de_costo', operator: 'neq', value: 'Sur' },
          { field: 'account_id', operator: 'eq', value: cashA },
        ],
      });
      expect(neq.data).toEqual([{ debit: '710.00' }]);

      const within = await query(orgA, {
        measures: ['debit'],
        filters: [
          { field: 'proyecto', operator: 'in', value: ['P2', 'P9'] },
          { field: 'account_id', operator: 'eq', value: cashA },
        ],
      });
      expect(within.data).toEqual([{ debit: '100.00' }]);
    });

    it('naming another company in the call does not reach its data: the policy answers, not the WHERE', async () => {
      const result = await db.asTenant(orgA, () =>
        service.query(orgB, { ledgerId: ledgerOf[orgB], measures: ['debit'] } as AnalyticalQueryDto, { page: 1, limit: 10 }),
      );
      expect(result.data).toEqual([{ debit: null }]);
    });

    it('refuses a field name outside the allowed characters', async () => {
      await expect(
        query(orgA, { dimensions: [`x') OR 1=1 --`] }),
      ).rejects.toMatchObject({ messageKey: 'analytical_reporting.dimension_field_name_contains_invalid_characters' });
    });
  });

  describe('rebuild and drift', () => {
    it('both refuse to run without a tenant context', async () => {
      await expect(db.uow.query(`SELECT analytics_rebuild_organization()`)).rejects.toMatchObject({ code: '42501' });
      await expect(db.uow.query(`SELECT * FROM analytics_fact_drift()`)).rejects.toMatchObject({ code: '42501' });
    });

    it('a rebuild that fails reaches the caller as the failure it is, not as a 400 carrying its message', async () => {
      // It used to catch every error and throw BadRequestError with the raw message as a parameter:
      // a refusal of the database read as the caller's mistake, and its text went out in the body.
      const failure = service.rebuildFacts();
      await expect(failure).rejects.toMatchObject({ code: '42501' });
      await expect(failure).rejects.not.toMatchObject({ messageKey: expect.anything() });
    });

    it('a current cube has no drift', async () => {
      expect(await db.asTenant(orgA, () => service.drift())).toEqual({ missing: 0, unexpected: 0 });
    });

    it('rebuilding recomputes the caller’s facts and leaves every other company’s alone', async () => {
      const otherBefore = await facts('organization_id = $1', [orgB]);
      // Tampered behind the triggers' back, as only the owner can.
      await db.admin.query(`UPDATE analytical_ledger_facts SET debit = 1 WHERE organization_id = $1 AND debit > 0`, [orgA]);
      await db.admin.query(`UPDATE analytical_ledger_facts SET credit = 7 WHERE organization_id = $1 AND credit > 0`, [orgB]);

      const message = await db.asTenant(orgA, () => service.rebuildFacts());
      expect(message.messageKey).toBe('analytical_reporting.facts_rebuilt_p1');
      expect(await db.asTenant(orgA, () => service.drift())).toEqual({ missing: 0, unexpected: 0 });
      expect((await facts('organization_id = $1 AND credit = 7', [orgB])).length).toBeGreaterThan(0);

      await db.admin.query(`UPDATE analytical_ledger_facts SET credit = 999 WHERE organization_id = $1 AND credit = 7`, [orgB]);
      expect(await facts('organization_id = $1', [orgB])).toEqual(
        otherBefore.map((row: Record<string, unknown>) => ({ ...row, refreshed_at: expect.any(Date) })),
      );
    });

    it('the hourly check finds a drift, repairs it, and counts it without naming the company', async () => {
      const [victim] = await facts('organization_id = $1', [orgA]);
      await db.admin.query(`DELETE FROM analytical_ledger_facts WHERE journal_entry_line_id = $1`, [victim.journal_entry_line_id]);
      await db.admin.query(
        `INSERT INTO analytical_ledger_facts (journal_entry_line_id, ledger_id, journal_entry_id, organization_id, date, year, month, quarter, account_id, debit, credit, net_change)
         SELECT jel.id, $2, je.id, je.organization_id, je.date, 2026, 1, 1, jel.account_id, 1, 0, 1
           FROM journal_entry_lines jel JOIN journal_entries je ON je.id = jel.journal_entry_id
          WHERE je.organization_id = $1 AND je.status = 'Draft' LIMIT 1`,
        [orgA, ledgerOf[orgA]],
      );
      expect(await db.asTenant(orgA, () => service.drift())).toEqual({ missing: 1, unexpected: 1 });

      const before = await driftCounter();
      await new AnalyticalReportingCron(service, db.uow).handleCron([orgA, orgB]);

      expect(await db.asTenant(orgA, () => service.drift())).toEqual({ missing: 0, unexpected: 0 });
      const after = await driftCounter();
      expect(after.missing - before.missing).toBe(1);
      expect(after.unexpected - before.unexpected).toBe(1);
      const exposed = await register.metrics();
      expect(exposed).not.toContain(orgA);
      expect(exposed).toMatch(/analytics_fact_check_last_success_timestamp_seconds [1-9]/);
    });
  });
});

async function driftCounter(): Promise<{ missing: number; unexpected: number }> {
  const metric = register.getSingleMetric('analytics_fact_drift_rows_total');
  const values = metric ? (await metric.get()).values : [];
  const of = (kind: string) => values.find((v) => v.labels['kind'] === kind)?.value ?? 0;
  return { missing: of('missing'), unexpected: of('unexpected') };
}
