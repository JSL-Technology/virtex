import { DataSource } from 'typeorm';
import { createTestOrganization, deleteTestOrganizations, describeWithDb, dropTestOrganization, newId, openTestDataSource } from '../common/database/testing/integration-db';
import { createTestTaxpayer } from '../common/database/testing/test-taxpayer';

/** Audit 2026-12-12, H-07: issued fiscal records are kept for the market's period (DO: ten years). */
// AUDIT-005: administrator by design — the subject is the database's own guard on fiscal records, which must refuse a deletion from whoever runs it, the schema's owner included; what the application role may do is asserted from its privileges.
describeWithDb('fiscal records cannot be deleted while they must be kept', () => {
  let ds: DataSource;
  let organizationId: string;

  beforeAll(async () => {
    ds = await openTestDataSource();
    organizationId = await createTestOrganization(ds, 'QA-RETENCION');
    await ds.query(`UPDATE organizations SET country = 'DO' WHERE id = $1`, [organizationId]);
  });

  afterAll(() => dropTestOrganization(ds, organizationId));

  /** Statements that would leave a mark if the guard failed, in a transaction that never commits. */
  const undone = async <T>(work: (query: (sql: string) => Promise<unknown>) => Promise<T>): Promise<T> => {
    const runner = ds.createQueryRunner();
    await runner.startTransaction();
    try {
      return await work((sql) => runner.query(sql));
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  };

  const received = async (receivedAt: string) => {
    const id = await newId(ds);
    await ds.query(
      `INSERT INTO received_fiscal_documents (id, organization_id, country_code, kind, issuer_tax_id, document_number, status, payload, received_at)
       VALUES ($1, $2, 'DO', 'FISCAL_DOCUMENT', '131190316', $3, 'RECEIVED', '<ECF/>', $4)`,
      [id, organizationId, `E31${String(Math.floor(Math.random() * 1e10)).padStart(10, '0')}`, receivedAt],
    );
    return id;
  };

  it('refuses to delete a received e-CF inside the ten years, whatever path issues the DELETE', async () => {
    const id = await received(new Date().toISOString());
    await expect(ds.query(`DELETE FROM received_fiscal_documents WHERE id = $1`, [id])).rejects.toMatchObject({
      message: expect.stringContaining('período de conservación (10 años'),
    });
  });

  it('lets go of one past its period, and of any under the declared exception', async () => {
    const old = await received('2014-01-15T12:00:00Z');
    await expect(ds.query(`DELETE FROM received_fiscal_documents WHERE id = $1`, [old])).resolves.toBeDefined();

    const recent = await received(new Date().toISOString());
    await ds.transaction(async (manager) => {
      await manager.query(`SET LOCAL virtex.fiscal_retention_override = 'on'`);
      await manager.query(`DELETE FROM received_fiscal_documents WHERE id = $1`, [recent]);
    });
    expect(await ds.query(`SELECT 1 FROM received_fiscal_documents WHERE id = $1`, [recent])).toHaveLength(0);
  });

  describe('closing the company (audit 2026-12-18, R-06)', () => {
    /** One guarded row of `table`, by the least its own constraints ask for. */
    const HELD: Record<string, (org: string) => Promise<unknown>> = {
      pos_sales: async (org) =>
        ds.query(`INSERT INTO pos_sales (id, organization_id, "terminalId", fiscal_number) VALUES ($1, $2, 'T1', 'B0200000001')`, [await newId(ds), org]),
      received_fiscal_documents: async (org) =>
        ds.query(
          `INSERT INTO received_fiscal_documents (id, organization_id, country_code, kind, issuer_tax_id, document_number, status, payload, received_at)
           VALUES ($1, $2, 'DO', 'FISCAL_DOCUMENT', '131190316', 'E310000000001', 'RECEIVED', '<ECF/>', now())`,
          [await newId(ds), org],
        ),
      fiscal_report_filings: async (org) =>
        ds.query(
          `INSERT INTO fiscal_report_filings (organization_id, kind, year, month, last_hash, last_generated_at) VALUES ($1, '606', 2026, 11, 'x', now())`,
          [org],
        ),
    };

    // A company with an RNC of its own, drawn for this run: a fixed one is shared with other suites
    // (`UQ_organizations_tax_id_country`), and the closure record keeps whichever the company held.
    const company = (label: string) => createTestTaxpayer(ds, label);

    const closures = (id: string) =>
      ds.query(`SELECT legal_name, tax_id, held_records, kept_until > now() + interval '9 years' AS kept, reason FROM fiscal_retention_closures WHERE closed_organization_id = $1`, [id]);

    it.each(Object.keys(HELD))('is refused, with nothing configured, while it holds a row of %s', async (table) => {
      const { id } = await company('QA-BAJA');
      await HELD[table](id);
      await expect(ds.query(`DELETE FROM organizations WHERE id = $1`, [id])).rejects.toMatchObject({
        message: expect.stringMatching(new RegExp(`período de conservación.*"${table}": 1`)),
      });
      expect(await ds.query(`SELECT 1 FROM ${table} WHERE organization_id = $1`, [id])).toHaveLength(1);
      await deleteTestOrganizations(ds, id);
    });

    it('is refused to a role the row-level policies apply to, which would count no rows of its own accord', async () => {
      const { id } = await company('QA-BAJA-RLS');
      await HELD['received_fiscal_documents'](id);
      await undone(async (query) => {
        await query(`CREATE ROLE virtex_qa_operator NOLOGIN`);
        await query(`GRANT SELECT, DELETE ON ALL TABLES IN SCHEMA public TO virtex_qa_operator`);
        await query(`SET LOCAL ROLE virtex_qa_operator`);
        await expect(query(`DELETE FROM organizations WHERE id = '${id}'`)).rejects.toMatchObject({
          message: expect.stringContaining('período de conservación'),
        });
      });
      await deleteTestOrganizations(ds, id);
    });

    it('goes ahead only with a stated reason, and leaves a record that outlives the company', async () => {
      const { id, taxId } = await company('QA-BAJA-MOTIVO');
      await HELD['pos_sales'](id);
      const close = (reason?: string) =>
        ds.transaction(async (manager) => {
          await manager.query(`SET LOCAL virtex.fiscal_retention_override = 'on'`);
          if (reason) await manager.query(`SELECT set_config('virtex.fiscal_retention_reason', $1, true)`, [reason]);
          await manager.query(`DELETE FROM organizations WHERE id = $1`, [id]);
        });
      await expect(close()).rejects.toMatchObject({ message: expect.stringContaining('exige declarar el motivo') });
      expect(await closures(id)).toHaveLength(0);

      await close('Baja pedida por el cliente; archivo entregado');
      expect(await ds.query(`SELECT 1 FROM pos_sales WHERE organization_id = $1`, [id])).toHaveLength(0);
      const [record, ...others] = await closures(id);
      expect(others).toHaveLength(0);
      expect(record).toMatchObject({ tax_id: taxId, held_records: { pos_sales: 1 }, kept: true, reason: 'Baja pedida por el cliente; archivo entregado' });

      await expect(ds.query(`DELETE FROM fiscal_retention_closures WHERE closed_organization_id = $1`, [id])).rejects.toMatchObject({
        message: expect.stringContaining('no se modifica ni se borra'),
      });
    });

    it('goes through without ceremony when nothing is held: no record, or only ones past their period', async () => {
      const { id: empty } = await company('QA-BAJA-VACIA');
      await ds.query(`DELETE FROM organizations WHERE id = $1`, [empty]);

      const { id: old } = await company('QA-BAJA-ANTIGUA');
      await ds.query(
        `INSERT INTO received_fiscal_documents (id, organization_id, country_code, kind, issuer_tax_id, document_number, status, payload, received_at)
         VALUES ($1, $2, 'DO', 'FISCAL_DOCUMENT', '131190316', 'E310000000002', 'RECEIVED', '<ECF/>', '2014-01-15')`,
        [await newId(ds), old],
      );
      await ds.query(`DELETE FROM organizations WHERE id = $1`, [old]);
      expect(await ds.query(`SELECT 1 FROM organizations WHERE id = ANY($1)`, [[empty, old]])).toHaveLength(0);
      expect(await closures(old)).toHaveLength(0);
    });
  });

  it('refuses to empty a guarded table, which fires no row trigger', async () => {
    // It asks for every table that refers to this one, exclusively, in the database the other suites are
    // using at the same time. PostgreSQL looks for a deadlock after a second of waiting and cancels
    // either side: given up before that, this never costs another suite its test.
    const attempt = (table: string) =>
      undone(async (query) => {
        await query(`SET LOCAL statement_timeout = '700ms'`);
        return query(`TRUNCATE "${table}" CASCADE`).then(
          () => ({ code: null, message: 'emptied' }),
          (error: { code: string; message: string }) => error,
        );
      });
    for (const table of ['received_fiscal_documents', 'invoices', 'organizations']) {
      let answer = await attempt(table);
      for (let again = 0; answer.code === '57014' && again < 60; again++) {
        await new Promise((resolve) => setTimeout(resolve, 100 + Math.random() * 200));
        answer = await attempt(table);
      }
      expect(answer.message).toContain('no se vacía');
    }
  });

  it('gives the application’s role no way to delete a company or to shorten what the law keeps', async () => {
    const [{ known }] = await ds.query(`SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') AS known`);
    if (!known) return;
    const [granted] = await ds.query(
      `SELECT has_table_privilege('virtex_app', 'organizations', 'DELETE') AS company,
              has_table_privilege('virtex_app', 'fiscal_retention_policies', 'UPDATE') AS policy,
              has_table_privilege('virtex_app', 'fiscal_retention_closures', 'SELECT') AS closures`,
    );
    expect(granted).toEqual({ company: false, policy: false, closures: false });
  });

  it('guards every table that keeps a document the authority may ask for', async () => {
    const guarded = await ds.query(
      `SELECT c.relname AS table FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE t.tgfoid = '"virtex_guard_fiscal_record_delete"'::regproc ORDER BY 1`,
    );
    expect(guarded.map((row: { table: string }) => row.table)).toEqual([
      'fiscal_contingencies',
      'fiscal_counterparty_deliveries',
      'fiscal_document_events',
      'fiscal_report_filings',
      'fiscal_submission_attempts',
      'fiscal_submission_rejections',
      'fiscal_submission_transitions',
      'fiscal_submissions',
      'invoices',
      'pos_sale_returns',
      'pos_sales',
      'received_fiscal_documents',
      'vendor_bills',
      'vendor_debit_note',
    ]);
  });
});
