import { DataSource } from 'typeorm';
import { describeWithDb, dropTestOrganization, openTestDataSource } from '../common/database/testing/integration-db';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { AutoReversalService, dueAccruals } from './auto-reversal.service';
import { JournalEntry } from './entities/journal-entry.entity';
import { JournalEntriesService } from './journal-entries.service';
import { ledgerServiceFor } from './journal-entries.testing';
import { createLedgerCompany, type LedgerCompany } from './testing/ledger-company';
import { changeAuditFor } from '../audit/contracts/audit-trail.testing';

const ACTOR = '11111111-1111-4111-8111-111111111111';

/**
 * An accrual marked «reverse next month» was reversed by a job registered nowhere, and by a button
 * that posted it a second time (audit 2026-12-21, C-34).
 */
describeWithDb('accruals are reversed when their day comes', () => {
  let ds: DataSource;
  let company: LedgerCompany;
  let entries: JournalEntriesService;
  let job: AutoReversalService;
  let today: string;

  beforeAll(async () => {
    ds = await openTestDataSource();
    company = await createLedgerCompany(ds, 'devengos');
    entries = ledgerServiceFor(ds, { audit: company.audit });
    job = new AutoReversalService(ds, entries, changeAuditFor(ds));
    today = await organizationToday(ds.manager, company.organizationId);
  });
  afterAll(() => dropTestOrganization(ds, company?.organizationId));

  const accrue = (date: string, amount = 900) =>
    entries.create(
      company.entry(date, [
        { account: 'expense', debit: amount },
        { account: 'accrued', credit: amount },
      ]),
      company.organizationId,
      { actorUserId: ACTOR, reversesNextPeriod: true },
    );
  const due = async () => (await dueAccruals(ds, company.organizationId, today)).map((row) => row.id);
  const reversalsOf = (id: string) => ds.getRepository(JournalEntry).find({ where: { reversesEntryId: id } });
  const failuresOf = (id: string) =>
    ds.query(`SELECT "new_value" FROM "audit_logs" WHERE "entity_id" = $1 AND "new_value"->>'event' = 'accrual-reversal-failed'`, [id]);

  it('takes everything that is due, whatever month it fell in, and each only once', async () => {
    const march = await accrue('03-31');
    const june = await accrue('06-30');
    expect(await due()).toEqual([march.id, june.id]);

    expect(await job.reverseDue(company.organizationId)).toBe(2);
    expect(await reversalsOf(march.id)).toMatchObject([{ date: `${company.year}-04-01` }]);
    expect(await reversalsOf(june.id)).toMatchObject([{ date: `${company.year}-07-01` }]);

    expect(await job.reverseDue(company.organizationId)).toBe(0);
    // A person pressing the button the job has already pressed gets the same reversal, not another.
    const again = await entries.createReversalEntry(march.id, company.organizationId, { actorUserId: ACTOR });
    expect((await reversalsOf(march.id)).map((row) => row.id)).toEqual([again.id]);
  });

  it('leaves alone one whose month has not come', async () => {
    const accrual = await accrue(today);
    expect(await due()).not.toContain(accrual.id);
    await expect(entries.createReversalEntry(accrual.id, company.organizationId, { actorUserId: ACTOR })).rejects.toMatchObject({
      messageKey: 'journal_entries.accrual_not_due_yet',
    });
  });

  it('books it today when the month it belonged to has been closed since', async () => {
    const accrual = await accrue('07-31');
    await ds.query(`UPDATE accounting_periods SET status = 'CLOSED' WHERE organization_id = $1 AND start_date = $2`, [company.organizationId, `${company.year}-08-01`]);
    await job.reverseDue(company.organizationId);
    expect(await reversalsOf(accrual.id)).toMatchObject([{ date: today }]);
  });

  it('one that cannot be reversed does not stop the rest, says why once, and is tried again', async () => {
    const stuck = await accrue('09-30');
    const fine = await accrue('10-31');
    await ds.query(`UPDATE journal_entry_lines SET is_reconciled = true WHERE journal_entry_id = $1`, [stuck.id]);

    expect(await job.reverseDue(company.organizationId)).toBe(1);
    expect(await reversalsOf(fine.id)).toHaveLength(1);
    await job.reverseDue(company.organizationId);
    expect(await failuresOf(stuck.id)).toMatchObject([
      { new_value: { reason: { messageKey: 'journal_entries.entry_containing_reconciled_lines_cannot_reversed' } } },
    ]);
    expect(await due()).toEqual([stuck.id]);

    await ds.query(`UPDATE journal_entry_lines SET is_reconciled = false WHERE journal_entry_id = $1`, [stuck.id]);
    expect(await job.reverseDue(company.organizationId)).toBe(1);
    expect(await due()).toEqual([]);
  });
});
