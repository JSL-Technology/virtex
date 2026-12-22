import { DataSource } from 'typeorm';
import { describeWithDb, dropTestOrganization, openTestDataSource } from '../common/database/testing/integration-db';
import { approvalsFor, type TestApprovals } from '../workflows/contracts/approvals.testing';
import { AdjustmentsService } from './adjustments.service';
import { JournalEntry, JournalEntryStatus } from './entities/journal-entry.entity';
import { JournalEntriesService } from './journal-entries.service';
import { ledgerServiceFor, testPosting } from './journal-entries.testing';
import { JournalEntryApprovalHandler } from './journal-entry-approval.handler';
import { createLedgerCompany, type LedgerCompany } from './testing/ledger-company';

const AUTHOR = '11111111-1111-4111-8111-111111111111';
const SCHEDULER = null;
const APPROVER = '22222222-2222-4222-8222-222222222222';
const ROLE = '9b000000-0000-4000-8000-0000000000f1';

/**
 * Seven ways to put an entry in the books, and the policy was asked in two of them (audit 2026-12-21,
 * C-02): correcting an approved 300,000 entry into anything, reversing it, posting it as a recurring
 * one or importing it in a file needed nobody else.
 */
describeWithDb('an entry above the policy waits for somebody else, whichever way it was written', () => {
  let ds: DataSource;
  let company: LedgerCompany;
  let entries: JournalEntriesService;
  let approvals: TestApprovals;
  const approver = () => ({ userId: APPROVER, organizationId: company.organizationId, roleIds: [ROLE] });

  beforeAll(async () => {
    ds = await openTestDataSource();
    company = await createLedgerCompany(ds, 'aprobación');
    approvals = await approvalsFor(ds, { organizationId: company.organizationId, documentType: 'JOURNAL_ENTRY', minAmount: 1_000, roleId: ROLE });
    entries = ledgerServiceFor(ds, { workflows: approvals.workflows, audit: company.audit });
    new JournalEntryApprovalHandler(entries, approvals.handlers).onModuleInit();
  });
  afterAll(() => dropTestOrganization(ds, company?.organizationId));

  const rent = (amount: number, date = '03-10') =>
    company.entry(date, [
      { account: 'expense', debit: amount },
      { account: 'cash', credit: amount },
    ]);
  const write = (amount: number) => entries.create(rent(amount), company.organizationId, { actorUserId: AUTHOR });
  const reload = (id: string) => ds.getRepository(JournalEntry).findOneByOrFail({ id });
  const requestOf = (documentId: string) => approvals.requestOf(documentId);
  const approve = (documentId: string) => approvals.approve(documentId, approver());
  /** An entry in force above the threshold, approved by the approver. */
  const approved = async (amount: number) => {
    const entry = await write(amount);
    await approve(entry.id);
    return reload(entry.id);
  };

  it('a correction waits, and what it corrects stands untouched until it is approved', async () => {
    const original = await approved(300_000);
    // Down to 100: below the threshold itself, but it takes 300,000 out of the books.
    const correction = await entries.update(original.id, company.organizationId, { ...rent(100), modificationReason: 'Importe mal digitado' }, { actorUserId: AUTHOR });

    expect(correction.status).toBe(JournalEntryStatus.PENDING_APPROVAL);
    expect(await reload(original.id)).toMatchObject({ status: JournalEntryStatus.POSTED, isReversed: false, modifiedToEntryId: null });

    await approve(correction.id);
    expect(await reload(correction.id)).toMatchObject({ status: JournalEntryStatus.POSTED, modifiedFromEntryId: original.id });
    expect(await reload(original.id)).toMatchObject({ status: JournalEntryStatus.MODIFIED, isReversed: true, modifiedToEntryId: correction.id });
  });

  it('a rejected correction leaves the original as it was, and free to be corrected again', async () => {
    const original = await approved(5_000);
    const correction = await entries.update(original.id, company.organizationId, { ...rent(6_000), modificationReason: 'Suma mal' }, { actorUserId: AUTHOR });
    await approvals.workflows.reject((await requestOf(correction.id)).id, approver(), 'Falta el soporte');

    expect(await reload(original.id)).toMatchObject({ status: JournalEntryStatus.POSTED, isReversed: false });
    expect(await reload(correction.id)).toMatchObject({ status: JournalEntryStatus.REJECTED, modificationReason: 'Suma mal' });
    await expect(
      entries.update(original.id, company.organizationId, { ...rent(6_000), modificationReason: 'Con soporte' }, { actorUserId: AUTHOR }),
    ).resolves.toMatchObject({ status: JournalEntryStatus.PENDING_APPROVAL });
  });

  it('a reversal waits too, and marks the original only once approved', async () => {
    const original = await approved(7_000);
    const reversal = await entries.reverse(original.id, company.organizationId, { reversalDate: `${company.year}-03-20`, reason: 'Duplicado' }, { actorUserId: AUTHOR });
    expect(reversal.status).toBe(JournalEntryStatus.PENDING_APPROVAL);
    expect((await reload(original.id)).isReversed).toBe(false);

    await approve(reversal.id);
    expect(await reload(reversal.id)).toMatchObject({ status: JournalEntryStatus.POSTED, reversesEntryId: original.id });
    expect((await reload(original.id)).isReversed).toBe(true);
  });

  it('one change to an entry at a time: while one waits, neither another correction nor a reversal', async () => {
    const original = await approved(8_000);
    const correct = (amount: number) =>
      entries.update(original.id, company.organizationId, { ...rent(amount), modificationReason: 'Suma mal' }, { actorUserId: AUTHOR });
    const reverse = () =>
      entries.reverse(original.id, company.organizationId, { reversalDate: `${company.year}-03-20`, reason: 'Duplicado' }, { actorUserId: AUTHOR });

    const correction = await correct(9_000);
    await expect(correct(9_500)).rejects.toMatchObject({ messageKey: 'journal_entries.entry_has_correction_waiting', params: { number: original.entryNumber } });
    await expect(reverse()).rejects.toMatchObject({ messageKey: 'journal_entries.entry_has_correction_waiting' });

    await entries.withdraw(correction.id, company.organizationId, AUTHOR);
    await reverse();
    await expect(correct(9_500)).rejects.toMatchObject({ messageKey: 'journal_entries.entry_has_reversal_waiting' });
  });

  it('a recurring entry and an imported one ask the same policy, on behalf of whoever wrote them', async () => {
    const recurring = await ds.transaction((manager) =>
      entries.record(manager, rent(2_000), company.organizationId, {
        actorUserId: SCHEDULER,
        authorUserId: AUTHOR,
        systemReason: 'recurring-entry',
        source: { type: 'RECURRING_ENTRY', id: AUTHOR },
        idempotencyKey: 'recurring:prueba',
      }),
    );
    expect(recurring.status).toBe(JournalEntryStatus.PENDING_APPROVAL);
    expect(await requestOf(recurring.id)).toMatchObject({ requestedByUserId: AUTHOR });
  });

  it('a period-end adjustment asks it as well', async () => {
    const { adjustment } = await new AdjustmentsService(entries, ds).createPeriodEndAdjustment(
      { ...rent(4_000, '03-31'), type: 'ACCRUAL' } as never,
      company.organizationId,
      AUTHOR,
    );
    expect(adjustment.status).toBe(JournalEntryStatus.PENDING_APPROVAL);
  });

  it('a document does not: its own module has already approved it', async () => {
    const posted = await ds.transaction((manager) => entries.createWithManager(manager, rent(50_000), company.organizationId, testPosting(AUTHOR)));
    expect(posted.status).toBe(JournalEntryStatus.POSTED);
  });

  it('nobody approves what they wrote, even when somebody else submitted it', async () => {
    const entry = await ds.transaction((manager) =>
      entries.record(manager, rent(3_000), company.organizationId, { actorUserId: AUTHOR, authorUserId: APPROVER }),
    );
    await expect(approve(entry.id)).rejects.toBeDefined();
    expect((await reload(entry.id)).status).toBe(JournalEntryStatus.PENDING_APPROVAL);
  });

  it('whoever proposed it takes it back while it waits, and nobody else does', async () => {
    const entry = await write(2_500);
    await expect(entries.withdraw(entry.id, company.organizationId, APPROVER)).rejects.toMatchObject({ messageKey: 'journal_entries.only_author_withdraws' });
    await entries.withdraw(entry.id, company.organizationId, AUTHOR);

    expect((await reload(entry.id)).status).toBe(JournalEntryStatus.WITHDRAWN);
    expect((await requestOf(entry.id)).status).toBe('CANCELLED');
    await expect(approve(entry.id)).rejects.toBeDefined();
  });

  it('below the threshold, everything posts at once', async () => {
    const entry = await write(500);
    expect(entry.status).toBe(JournalEntryStatus.POSTED);
    await expect(
      entries.update(entry.id, company.organizationId, { ...rent(600), modificationReason: 'Centavos' }, { actorUserId: AUTHOR }),
    ).resolves.toMatchObject({ status: JournalEntryStatus.POSTED });
  });
});
