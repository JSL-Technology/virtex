import { DataSource, EntityManager } from 'typeorm';
import { IntercompanyService } from './intercompany.service';
import { Journal } from '../journal-entries/entities/journal.entity';
import { SYSTEM_JOURNALS } from '../contracts/ledger-posting/system-journals';
import { createTestOrganization, describeWithDb, dropTestOrganization, openTestDataSource } from '../common/database/testing/integration-db';

/**
 * An intercompany entry goes into the general journal, not into whichever journal of type GENERAL
 * the database returns first (FINB-40).
 *
 * A company is provisioned with six journals of type GENERAL — payroll, general, depreciation,
 * closing, fixed assets and inflation adjustment — and the lookup asked for the type. The entry
 * was numbered in that journal's sequence: a transfer between companies could sit in the payroll
 * journal. Against the migrated schema, with the journals a provisioned company has.
 */
describeWithDb('the intercompany entry finds its journal by code', () => {
  let ds: DataSource;
  let organizationId: string;

  const requireGeneralJournal = (manager: EntityManager) =>
    (
      new IntercompanyService(ds, {} as never, {} as never, {} as never, {} as never) as unknown as {
        requireGeneralJournal: (manager: EntityManager, organizationId: string) => Promise<Journal>;
      }
    ).requireGeneralJournal(manager, organizationId);

  beforeAll(async () => {
    ds = await openTestDataSource();
    organizationId = await createTestOrganization(ds, 'QA intercompañía');
    // Payroll first, as a company created before the general journal would have it; the rest of the
    // catalogue after it.
    const catalogue = Object.values(SYSTEM_JOURNALS);
    const ordered = [
      ...catalogue.filter((journal) => journal.code === SYSTEM_JOURNALS.payroll.code),
      ...catalogue.filter((journal) => journal.code !== SYSTEM_JOURNALS.payroll.code),
    ];
    for (const journal of ordered) {
      await ds.query(`INSERT INTO journals (organization_id, code, name, type) VALUES ($1, $2, $2, $3)`, [
        organizationId,
        journal.code,
        journal.type,
      ]);
    }
  }, 60_000);

  afterAll(async () => {
    await dropTestOrganization(ds, organizationId);
  }, 120_000);

  it('several journals share the type, so the type does not identify one', async () => {
    const [{ n }] = await ds.query(
      `SELECT COUNT(*)::int AS n FROM journals WHERE organization_id = $1 AND type = 'GENERAL'`,
      [organizationId],
    );
    // Which of the six a lookup by type returns is not asserted: it asks for no order, so PostgreSQL
    // answers with whichever its pages hold first, and that depends on what other suites deleted.
    expect(n).toBe(6);
  });

  it('the intercompany entry is posted to the general journal', async () => {
    const journal = await ds.transaction((manager) => requireGeneralJournal(manager));
    expect(journal.code).toBe(SYSTEM_JOURNALS.general.code);
  });

  // The test above could pass by luck with a lookup by type. This one cannot: with the general
  // journal gone, five others of its type remain for such a lookup to return.
  it('without its general journal the entry is refused, not posted to another of the same type', async () => {
    const runner = ds.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query(`DELETE FROM journals WHERE organization_id = $1 AND code = $2`, [
        organizationId,
        SYSTEM_JOURNALS.general.code,
      ]);
      await expect(requireGeneralJournal(runner.manager)).rejects.toMatchObject({
        messageKey: 'intercompany.organization_organization_id_has_no_general',
      });
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });
});
