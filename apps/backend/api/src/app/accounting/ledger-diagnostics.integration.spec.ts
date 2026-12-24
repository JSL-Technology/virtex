import { DataSource } from 'typeorm';
import { describeWithDb, dropTestOrganization, openTestDataSource } from '../common/database/testing/integration-db';
import { AutoReversalService } from '../journal-entries/auto-reversal.service';
import { JournalEntriesService } from '../journal-entries/journal-entries.service';
import { ledgerServiceFor } from '../journal-entries/journal-entries.testing';
import { createLedgerCompany, type LedgerCompany } from '../journal-entries/testing/ledger-company';
import { LedgerDiagnosticsService } from './ledger-diagnostics.service';
import { changeAuditFor } from '../audit/contracts/audit-trail.testing';

const ACTOR = '11111111-1111-4111-8111-111111111111';

/** What was already wrong when the rules arrived: nothing refuses it any more, so somebody has to see it. */
describeWithDb('what there is to correct in the books', () => {
  let ds: DataSource;
  let company: LedgerCompany;
  let entries: JournalEntriesService;
  let diagnostics: LedgerDiagnosticsService;

  beforeAll(async () => {
    ds = await openTestDataSource();
    company = await createLedgerCompany(ds, 'diagnóstico');
    entries = ledgerServiceFor(ds, { audit: company.audit });
    diagnostics = new LedgerDiagnosticsService(ds);
  });
  afterAll(() => dropTestOrganization(ds, company?.organizationId));

  const post = (date: string, debit: 'cash' | 'expense', credit: 'accrued' | 'revenue', amount: number, more = {}) =>
    entries.create(company.entry(date, [{ account: debit, debit: amount }, { account: credit, credit: amount }]), company.organizationId, { actorUserId: ACTOR, ...more });
  const found = async (asOf = `${company.year}-12-31`) =>
    Object.fromEntries((await diagnostics.run(company.organizationId, asOf)).findings.map((finding) => [finding.kind, finding]));
  /** As a release before the rules left it: nothing today writes these, so the guards are stood down. */
  const asItWas = (sql: string, parameters: unknown[]) =>
    ds.transaction(async (manager) => {
      await manager.query(`SET LOCAL session_replication_role = replica`);
      await manager.query(sql, parameters);
    });

  it('finds nothing in books that are right', async () => {
    await post('03-10', 'cash', 'revenue', 20_000);
    expect(await found()).toEqual({});
  });

  it('an entry typed as a closing one by hand, until it is reversed', async () => {
    const rent = await post('03-15', 'expense', 'accrued', 77_000);
    await asItWas(`UPDATE journal_entries SET "entryType" = 'CLOSING_ENTRY' WHERE id = $1`, [rent.id]);

    expect((await found()).ENTRY_MISTYPED).toMatchObject({ count: 1, items: [{ subject: { id: rent.id, label: rent.entryNumber }, amount: 77_000 }] });

    await asItWas(`UPDATE journal_entries SET is_reversed = true WHERE id = $1`, [rent.id]);
    expect(await found()).toEqual({});
  });

  it('a closed year whose result was transferred twice', async () => {
    await asItWas(`UPDATE fiscal_years SET status = 'CLOSED' WHERE organization_id = $1 AND start_date = $2`, [company.organizationId, `${company.year}-01-01`]);
    // 20,000 earned and 77,000 spent, none of it transferred.
    expect((await found()).YEAR_RESULT_NOT_CLEARED).toMatchObject({ count: 1, items: [{ amount: -57_000, date: `${company.year}-12-31` }] });
    await asItWas(`UPDATE fiscal_years SET status = 'OPEN' WHERE organization_id = $1`, [company.organizationId]);
  });

  it('an accrual that could not be reversed, with why', async () => {
    const accrual = await post('04-30', 'expense', 'accrued', 900, { reversesNextPeriod: true });
    expect((await found(`${company.year}-04-30`)).ACCRUAL_NOT_REVERSED).toBeUndefined(); // not due yet
    await ds.query(`UPDATE journal_entry_lines SET is_reconciled = true WHERE journal_entry_id = $1`, [accrual.id]);
    await new AutoReversalService(ds, entries, changeAuditFor(ds)).reverseDue(company.organizationId);

    expect((await found()).ACCRUAL_NOT_REVERSED).toMatchObject({
      count: 1,
      items: [{ subject: { id: accrual.id }, amount: 900, reason: { messageKey: 'journal_entries.entry_containing_reconciled_lines_cannot_reversed' } }],
    });
  });

  it('what a control account holds of nobody', async () => {
    const sale = await entries.create(
      company.entry('05-10', [{ account: 'receivable', debit: 50_000, customerId: company.customerId }, { account: 'revenue', credit: 50_000 }]),
      company.organizationId,
      { actorUserId: ACTOR },
    );
    await asItWas(`UPDATE journal_entry_lines SET customer_id = NULL WHERE journal_entry_id = $1`, [sale.id]);
    expect((await found()).CONTROL_LINES_WITHOUT_PARTY).toMatchObject({
      count: 1,
      items: [{ subject: { type: 'ACCOUNT', id: company.account.receivable, label: '1201' }, amount: 50_000, count: 1 }],
    });
  });
});
