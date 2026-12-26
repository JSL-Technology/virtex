import { DataSource, QueryRunner } from 'typeorm';
import { createTestOrganization, describeWithDb, newId } from '../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../common/database/testing/migration-probe';
import { FiscalLedgerRecordsEarlierTransmissions1790203400000 } from '../database/migrations/1790203400000-FiscalLedgerRecordsEarlierTransmissions';

/**
 * The delivery ledger holds the transmissions made before it existed, as attempts whose delivery is
 * UNKNOWN (FiscalLedgerRecordsEarlierTransmissions1790203400000, L-5).
 *
 * Runs on a database of its own, migrated to just before this migration. A document is written there
 * as FiscalSubmissionDeliveryLedger1790131500000 found one: claimed three times, with the transition
 * that marked where its history starts, and one attempt the ledger already holds. The migration runs
 * forward, back and forward again, each step in a transaction of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('FiscalLedgerRecordsEarlierTransmissions migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  let org: string;
  let older: string;
  let newer: string;
  const migration = new FiscalLedgerRecordsEarlierTransmissions1790203400000();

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
  /** A document submitted for an invoice of its own, claimed `attempts` times. */
  const submission = async (name: string, attempts: number) => {
    const invoice = await newId(ds);
    await q.query(
      `INSERT INTO invoices (id, organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate", subtotal, tax, total,
                             total_in_base_currency, version, customer_id, status, currency_code)
       VALUES ($1, $2, $3, 'QA Cliente', '2026-12-18', '2026-12-18', 100, 18, 118, 118, 1, $4, 'Pending', 'DOP')`,
      [invoice, org, `QA-L5-${name}`, (await q.query(`INSERT INTO customers (organization_id) VALUES ($1) RETURNING id`, [org]))[0].id],
    );
    const [{ id }] = await q.query(
      `INSERT INTO fiscal_submissions (organization_id, invoice_id, country_code, regime, document_type, status, attempts)
       VALUES ($1, $2, 'DO', 'e-CF', '31', 'ERROR', $3) RETURNING id`,
      [org, invoice, attempts],
    );
    return id as string;
  };
  const ledger = async (id: string) =>
    q.query(
      `SELECT attempt, kind, delivery, finished_at IS NOT NULL AS finished, evidence ->> 'recordedBy' AS "recordedBy"
         FROM fiscal_submission_attempts WHERE submission_id = $1 ORDER BY attempt, kind`,
      [id],
    );

  beforeAll(async () => {
    probe = await openMigrationProbe('fiscal_ledger_earlier', migration);
    ds = probe.dataSource;
    org = await createTestOrganization(ds, 'QA-l5-ledger');
    q = ds.createQueryRunner();
    await committed(async () => {
      older = await submission('older', 3);
      // As the ledger's migration marked a document that already existed.
      await q.query(
        `INSERT INTO fiscal_submission_transitions (organization_id, submission_id, from_status, to_status, attempt, reason)
         VALUES ($1, $2, NULL, 'ERROR', 3, 'migration.history_starts_here')`,
        [org, older],
      );
      // The first of its transmissions, already in the ledger.
      await q.query(
        `INSERT INTO fiscal_submission_attempts (organization_id, submission_id, attempt, kind, finished_at, delivery)
         VALUES ($1, $2, 1, 'TRANSMIT', now(), 'NOT_DELIVERED')`,
        [org, older],
      );
      // Born after the ledger: its history needs nothing.
      newer = await submission('newer', 2);
    });
  });

  afterAll(async () => {
    await q?.release();
    await probe?.drop();
  });

  const BEFORE_LEDGER = 'FiscalLedgerRecordsEarlierTransmissions1790203400000';

  it('up writes each earlier transmission as an attempt of unknown delivery, and leaves what the ledger held', async () => {
    await committed(() => migration.up(q));

    expect(await ledger(older)).toEqual([
      { attempt: 1, kind: 'TRANSMIT', delivery: 'NOT_DELIVERED', finished: true, recordedBy: null },
      { attempt: 2, kind: 'TRANSMIT', delivery: 'UNKNOWN', finished: true, recordedBy: BEFORE_LEDGER },
      { attempt: 3, kind: 'TRANSMIT', delivery: 'UNKNOWN', finished: true, recordedBy: BEFORE_LEDGER },
    ]);
    expect(await ledger(newer)).toEqual([]);
  });

  it('down removes only what it wrote', async () => {
    await committed(() => migration.down(q));

    expect(await ledger(older)).toEqual([{ attempt: 1, kind: 'TRANSMIT', delivery: 'NOT_DELIVERED', finished: true, recordedBy: null }]);
    // The override was its transaction's alone: the guard of the fiscal records holds again.
    await expect(committed(() => q.query(`DELETE FROM fiscal_submission_attempts WHERE submission_id = $1`, [older]))).rejects.toThrow(
      /período de conservación/,
    );
  });

  it('up again: the same three attempts, once each', async () => {
    await committed(() => migration.up(q));
    await committed(() => migration.up(q));
    expect((await ledger(older)).map((row: { attempt: number; delivery: string }) => `${row.attempt}:${row.delivery}`)).toEqual([
      '1:NOT_DELIVERED',
      '2:UNKNOWN',
      '3:UNKNOWN',
    ]);
  });
});
