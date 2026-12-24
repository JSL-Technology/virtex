import { DataSource } from 'typeorm';
import { createTestOrganization, describeWithDb, dropTestOrganization, openTestDataSource } from '../common/database/testing/integration-db';
import { Ledger } from '../accounting/entities/ledger.entity';
import { Account } from '../chart-of-accounts/entities/account.entity';
import { AccountCategory, AccountNature, AccountType } from '../chart-of-accounts/enums/account-enums';
import { CreateJournalEntryDto } from './dto/create-journal-entry.dto';
import { Journal } from './entities/journal.entity';
import { JournalEntry, JournalEntryStatus } from './entities/journal-entry.entity';
import type { JournalEntriesService } from './journal-entries.service';
import { ledgerServiceFor, testPosting } from './journal-entries.testing';

/**
 * When the period of an entry is checked (R-15). Composing it and posting it in one go checks it once,
 * because it stays locked; posting what somebody approved days later checks it again, because it did not.
 */
describeWithDb('the period of an entry, against the real schema', () => {
  jest.setTimeout(120_000);
  const DATE = '2026-06-10';
  const ACTOR = '55555555-5555-4555-8555-555555555555';
  const APPROVER = '66666666-6666-4666-8666-666666666666';
  let ds: DataSource;
  let organizationId: string;
  let entries: JournalEntriesService;
  let entry: CreateJournalEntryDto;

  beforeAll(async () => {
    ds = await openTestDataSource();
    organizationId = await createTestOrganization(ds, 'posting-period');
    await ds.getRepository(Ledger).save({ organizationId, name: 'Principal', currency: 'DOP', isDefault: true, isActive: true });
    const journal = await ds.getRepository(Journal).save({ organizationId, code: 'GENERAL', name: 'Diario general', type: 'GENERAL' as const });
    const account = (code: string, type: AccountType, category: AccountCategory, nature: AccountNature) =>
      ds.getRepository(Account).save(ds.getRepository(Account).create({ organizationId, code, name: { es: code }, type, category, nature, isPostable: true, isActive: true }));
    const cash = await account('1101', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT);
    const sales = await account('4101', AccountType.REVENUE, AccountCategory.OPERATING_REVENUE, AccountNature.CREDIT);
    await ds.query(`INSERT INTO organization_settings (organization_id, base_currency) VALUES ($1, 'DOP')`, [organizationId]);
    await ds.query(
      `INSERT INTO accounting_periods (organization_id, name, start_date, end_date, status) VALUES ($1, 'Junio', '2026-06-01', '2026-06-30', 'OPEN')`,
      [organizationId],
    );
    entry = {
      date: DATE,
      description: 'Venta',
      journalId: journal.id,
      lines: [
        { accountId: cash.id, debit: 10, credit: 0 },
        { accountId: sales.id, debit: 0, credit: 10 },
      ],
    } as CreateJournalEntryDto;
    entries = ledgerServiceFor(ds);
  });
  afterAll(() => dropTestOrganization(ds, organizationId));

  const setPeriod = (status: 'OPEN' | 'CLOSED') =>
    ds.query(`UPDATE accounting_periods SET status = $2 WHERE organization_id = $1 AND $3::date BETWEEN start_date AND end_date`, [organizationId, status, DATE]);

  it('composes and posts at once with the period locked once, and nobody closes it meanwhile', async () => {
    await ds.transaction(async (manager) => {
      const asked = jest.spyOn(manager.queryRunner as NonNullable<typeof manager.queryRunner>, 'query');
      const posted = await entries.createWithManager(manager, entry, organizationId, testPosting(ACTOR));
      expect(posted.status).toBe(JournalEntryStatus.POSTED);
      const locks = asked.mock.calls.filter(([sql]) => /accounting_periods[\s\S]*FOR SHARE/i.test(String(sql)));
      asked.mockRestore();
      expect(locks).toHaveLength(1);
      await expect(
        ds.transaction(async (closing) => {
          await closing.query(`SET LOCAL lock_timeout = '200ms'`);
          await closing.query(`UPDATE accounting_periods SET status = 'CLOSED' WHERE organization_id = $1`, [organizationId]);
        }),
      ).rejects.toThrow(/lock timeout/);
    });
  });

  it('waits for a close under way, and then finds the period closed (GL-04)', async () => {
    const closing = ds.createQueryRunner();
    await closing.startTransaction();
    try {
      await closing.query(`UPDATE accounting_periods SET status = 'CLOSED' WHERE organization_id = $1`, [organizationId]);
      const posting = ds.transaction((manager) => entries.createWithManager(manager, entry, organizationId, testPosting(ACTOR))).then(
        () => 'posted',
        (error: { messageKey?: string }) => error.messageKey,
      );
      expect(await Promise.race([posting, new Promise((resolve) => setTimeout(() => resolve('waiting'), 500))])).toBe('waiting');
      await closing.commitTransaction();
      expect(await posting).toBe('accounting.transaction_date_falls_accounting_period_name');
    } finally {
      if (closing.isTransactionActive) await closing.rollbackTransaction();
      await closing.release();
      await setPeriod('OPEN');
    }
  });

  it('refuses the entry approved after its period closed', async () => {
    const pending = await ds.transaction(async (manager) => {
      const composed = await entries.createWithManager(manager, entry, organizationId, testPosting(ACTOR));
      // As one that waits for its approval is kept.
      await manager.query(`SET LOCAL session_replication_role = replica`);
      await manager.query(`UPDATE journal_entries SET status = 'Pending Approval', entry_number = NULL, posted_at = NULL WHERE id = $1`, [composed.id]);
      return manager.findOneOrFail(JournalEntry, { where: { id: composed.id }, relations: ['lines'] });
    });
    await setPeriod('CLOSED');
    try {
      await expect(ds.transaction((manager) => entries.postApproved(manager, pending, organizationId, APPROVER))).rejects.toMatchObject({
        response: expect.objectContaining({ message: 'accounting.transaction_date_falls_accounting_period_name' }),
      });
    } finally {
      await setPeriod('OPEN');
    }
    await expect(ds.transaction((manager) => entries.postApproved(manager, pending, organizationId, APPROVER))).resolves.toMatchObject({ status: JournalEntryStatus.POSTED });
  });
});
