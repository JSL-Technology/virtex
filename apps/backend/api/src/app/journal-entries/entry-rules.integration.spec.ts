import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DataSource } from 'typeorm';
import { describeWithDb, dropTestOrganization, openTestDataSource } from '../common/database/testing/integration-db';
import { AdjustmentsService } from './adjustments.service';
import { CreateJournalEntryDto } from './dto/create-journal-entry.dto';
import { UpdateJournalEntryDto } from './dto/journal-entry-actions.dto';
import { JournalEntryTemplate } from './entities/journal-entry-template.entity';
import { JournalEntryType } from './entities/journal-entry.entity';
import { Frequency, RecurringJournalEntry } from './entities/recurring-journal-entry.entity';
import { JournalEntriesService } from './journal-entries.service';
import { ledgerRegistryFor, ledgerServiceFor, testPosting } from './journal-entries.testing';
import { JournalEntryTemplatesService } from './journal-entry-templates.service';
import { RecurringJournalEntriesService } from './recurring-journal-entries.service';
import { createLedgerCompany, type LedgerCompany, type TestLine } from './testing/ledger-company';

const ACTOR = '11111111-1111-4111-8111-111111111111';

/**
 * One rule, whichever door the entry comes through (audit 2026-12-21: C-01, C-04, C-08, C-10).
 *
 * The answer used to depend on the door. An account an accountant had closed was refused nowhere; its
 * dates, only by the form; and a receivable moved without a customer through every one of them.
 */
describeWithDb('what an entry must meet, by every door', () => {
  let ds: DataSource;
  let company: LedgerCompany;
  let entries: JournalEntriesService;
  let recurring: RecurringJournalEntriesService;
  let templates: JournalEntryTemplatesService;
  let adjustments: AdjustmentsService;

  beforeAll(async () => {
    ds = await openTestDataSource();
    company = await createLedgerCompany(ds, 'reglas');
    entries = ledgerServiceFor(ds, { audit: company.audit });
    recurring = new RecurringJournalEntriesService({} as never, ds.getRepository(RecurringJournalEntry), {} as never, ds);
    templates = new JournalEntryTemplatesService(ds.getRepository(JournalEntryTemplate), entries, ds);
    adjustments = new AdjustmentsService(entries, ds);
  });
  afterAll(() => dropTestOrganization(ds, company?.organizationId));

  const balanced = (left: TestLine, right: TestLine['account'] = 'cash'): TestLine[] => [
    { ...left, debit: 100 },
    { account: right, credit: 100 },
  ];

  /** Every way an entry, or the recipe of one, enters the books. */
  const doors: Record<string, (lines: TestLine[]) => Promise<unknown>> = {
    'the entry form': (lines) => entries.create(company.entry('03-10', lines), company.organizationId, { actorUserId: ACTOR }),
    'an import, a recurring entry or a template being posted': (lines) =>
      ds.transaction((manager) =>
        entries.record(manager, company.entry('03-10', lines), company.organizationId, {
          actorUserId: null,
          systemReason: 'journal-entry-import',
          source: { type: 'JOURNAL_ENTRY_IMPORT', id: ACTOR },
        }),
      ),
    'saving a recurring entry': (lines) =>
      recurring.create(
        { description: 'Alquiler', journalId: company.journal.general, frequency: Frequency.MONTHLY, startDate: `${company.year}-03-01`, lines: company.entry('03-10', lines).lines } as never,
        company.organizationId,
        ACTOR,
      ),
    'saving a template': (lines) =>
      templates.create(
        {
          name: 'Alquiler',
          description: 'Alquiler',
          lines: company.entry('03-10', lines).lines.map(({ accountId, debit, customerId, supplierId }) => ({ accountId, type: debit ? 'DEBIT' : 'CREDIT', customerId, supplierId })),
        } as never,
        company.organizationId,
      ),
    'an auditor proposing an adjustment': (lines) =>
      ledgerRegistryFor(ds, entries).assertLines(ds.manager, company.organizationId, company.entry('12-31', lines).lines, `${company.year}-12-31`),
    'a period-end adjustment': (lines) =>
      adjustments.createPeriodEndAdjustment(
        { ...company.entry('03-31', lines), type: 'ACCRUAL' } as never,
        company.organizationId,
        ACTOR,
      ),
  };

  describe.each(Object.entries(doors))('%s', (_name, enter) => {
    it('refuses an account somebody deactivated', async () => {
      await ds.query(`UPDATE accounts SET "isActive" = false WHERE id = $1`, [company.account.prepaid]);
      try {
        await expect(enter(balanced({ account: 'prepaid' }))).rejects.toMatchObject({ messageKey: 'journal_entries.account_inactive' });
      } finally {
        await ds.query(`UPDATE accounts SET "isActive" = true WHERE id = $1`, [company.account.prepaid]);
      }
    });

    it('refuses a receivable without its customer, a payable without its supplier, and inventory altogether', async () => {
      await expect(enter(balanced({ account: 'receivable' }))).rejects.toMatchObject({ messageKey: 'journal_entries.line_needs_customer', params: { code: '1201' } });
      await expect(enter(balanced({ account: 'payable' }))).rejects.toMatchObject({ messageKey: 'journal_entries.line_needs_supplier' });
      await expect(enter(balanced({ account: 'inventory' }))).rejects.toMatchObject({ messageKey: 'journal_entries.inventory_moves_through_its_module' });
    });

    it('takes a receivable that names its customer', async () => {
      await expect(enter(balanced({ account: 'receivable', customerId: company.customerId }))).resolves.not.toThrow();
    });
  });

  it('a document is refused a closed account too, but a void of one is not: it copies what the ledger holds', async () => {
    const posted = await ds.transaction((manager) =>
      entries.createWithManager(manager, company.entry('03-12', balanced({ account: 'prepaid' })), company.organizationId, testPosting(ACTOR)),
    );
    await ds.query(`UPDATE accounts SET "isActive" = false WHERE id = $1`, [company.account.prepaid]);
    try {
      await expect(
        ds.transaction((manager) => entries.createWithManager(manager, company.entry('03-12', balanced({ account: 'prepaid' })), company.organizationId, testPosting(ACTOR))),
      ).rejects.toMatchObject({ messageKey: 'journal_entries.account_inactive' });
      await expect(
        ds.transaction((manager) =>
          entries.createSystemReversal(posted.id, company.organizationId, { reversalDate: `${company.year}-03-13`, reason: 'Anulada' }, manager, { actorUserId: ACTOR, systemReason: 'test' }),
        ),
      ).resolves.toMatchObject({ reversesEntryId: posted.id });
    } finally {
      await ds.query(`UPDATE accounts SET "isActive" = true WHERE id = $1`, [company.account.prepaid]);
    }
  });

  it('refuses the customer of another company', async () => {
    const other = await createLedgerCompany(ds, 'ajena');
    try {
      await expect(
        entries.create(company.entry('03-10', balanced({ account: 'receivable', customerId: other.customerId })), company.organizationId, { actorUserId: ACTOR }),
      ).rejects.toMatchObject({ messageKey: 'journal_entries.customer_not_of_company' });
    } finally {
      await ds.query(`DELETE FROM organizations WHERE id = $1`, [other.organizationId]);
    }
  });

  it('refuses a person the journal of a process of the product (C-10)', async () => {
    await expect(
      entries.create(company.entry('03-10', balanced({ account: 'expense' }), { journalId: company.journal.sales }), company.organizationId, { actorUserId: ACTOR }),
    ).rejects.toMatchObject({ messageKey: 'journal_entries.journal_takes_no_manual_entries', params: { code: 'VENTAS' } });
  });

  describe('the kind of entry is not the caller’s to choose (C-01)', () => {
    // As the application's own pipe is configured (`main.ts`): unknown fields are refused, not dropped.
    const refused = async (type: new () => object, body: object) =>
      (await validate(plainToInstance(type, body), { whitelist: true, forbidNonWhitelisted: true })).map((error) => error.property);

    it.each(['entryType', 'affectsOpeningBalance', 'systemReason', 'sourceType', 'allowClosedPeriod'])('a request that states %s is refused', async (field) => {
      const body = { ...company.entry('03-10', balanced({ account: 'expense' })), [field]: field === 'entryType' ? 'CLOSING_ENTRY' : true };
      expect(await refused(CreateJournalEntryDto, body)).toContain(field);
      expect(await refused(UpdateJournalEntryDto, { ...body, modificationReason: 'x' })).toContain(field);
    });

    it('and neither is it the database’s to accept: a closing entry with no closing behind it', async () => {
      await expect(
        ds.query(
          `INSERT INTO journal_entries (organization_id, ledger_id, journal_id, date, description, status, "entryType") VALUES ($1, $2, $3, $4, 'x', 'Draft', $5)`,
          [company.organizationId, company.ledgerId, company.journal.general, `${company.year}-03-10`, JournalEntryType.CLOSING_ENTRY],
        ),
      ).rejects.toThrow(/solo lo registra un proceso del sistema/);
    });
  });
});
