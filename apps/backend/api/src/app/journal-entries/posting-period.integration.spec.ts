import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { testExchangeRateResolver } from '../currencies/exchange-rate-resolver.testing';
import { Ledger } from '../accounting/entities/ledger.entity';
import { Account } from '../chart-of-accounts/entities/account.entity';
import { AccountCategory, AccountNature, AccountType } from '../chart-of-accounts/enums/account-enums';
import { CreateJournalEntryDto } from './dto/create-journal-entry.dto';
import { Journal } from './entities/journal.entity';
import { JournalEntry, JournalEntryStatus } from './entities/journal-entry.entity';
import { JournalEntryAttachment } from './entities/journal-entry-attachment.entity';
import { JournalEntriesService } from './journal-entries.service';
import { JournalEntryNumberingService } from './journal-entry-numbering.service';
import { numberSeriesFor } from '../shared/number-series/number-series.testing';
import { ChangeAuditAdapter } from '../audit/access-audit.adapter';
import { AuditTrailService } from '../audit/audit.service';
import { AuditLog } from '../audit/entities/audit-log.entity';

/**
 * When the period of an entry is checked (R-15). Composing it and posting it in one go checks it once,
 * because it stays locked; posting what somebody approved days later checks it again, because it did not.
 */
describeWithDb('the period of an entry, against the real schema', () => {
  jest.setTimeout(120_000);
  const DATE = '2026-06-10';
  const ACTOR = '55555555-5555-4555-8555-555555555555';
  let db: AppRoleHarness;
  let organizationId: string;
  let entries: JournalEntriesService;
  let entry: CreateJournalEntryDto;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'posting-period');
    await db.admin.getRepository(Ledger).save({ organizationId, name: 'Principal', currency: 'DOP', isDefault: true, isActive: true });
    const journal = await db.admin.getRepository(Journal).save({ organizationId, code: 'GENERAL', name: 'Diario general', type: 'GENERAL' as const });
    const account = (code: string, type: AccountType, category: AccountCategory, nature: AccountNature) =>
      db.admin.getRepository(Account).save(db.admin.getRepository(Account).create({ effectiveFrom: '2000-01-01', organizationId, code, name: { es: code }, type, category, nature, isPostable: true, isActive: true }));
    const cash = await account('1101', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT);
    const sales = await account('4101', AccountType.REVENUE, AccountCategory.OPERATING_REVENUE, AccountNature.CREDIT);
    await db.admin.query(`INSERT INTO organization_settings (organization_id, base_currency) VALUES ($1, 'DOP')`, [organizationId]);
    entry = {
      date: DATE,
      description: 'Venta',
      journalId: journal.id,
      lines: [
        { accountId: cash.id, debit: 10, credit: 0 },
        { accountId: sales.id, debit: 0, credit: 10 },
      ],
    } as CreateJournalEntryDto;
    entries = new JournalEntriesService(
      db.uow.getRepository(JournalEntry),
      db.uow.getRepository(JournalEntryAttachment),
      db.uow,
      {} as never,
      {} as never,
      { startApprovalProcess: jest.fn().mockResolvedValue(null), announcePending: jest.fn() } as never,
      new EventEmitter2(),
      { enforceLimit: jest.fn().mockResolvedValue(undefined) } as never,
      new JournalEntryNumberingService(numberSeriesFor(db.uow)),
      // The real audit trail: what a posting records is written in its own transaction, under RLS.
      new ChangeAuditAdapter(new AuditTrailService(db.uow.getRepository(AuditLog))),
      testExchangeRateResolver(db.uow),
    );
  });
  afterAll(() => dropTestOrganization(db.admin, organizationId));

  const setPeriod = (status: 'OPEN' | 'CLOSED') =>
    db.admin.query(`UPDATE accounting_periods SET status = $2 WHERE organization_id = $1 AND $3::date BETWEEN start_date AND end_date`, [organizationId, status, DATE]);

  it('composes and posts at once with the period locked once, and nobody closes it meanwhile', () =>
    db.asTenant(organizationId, async () => {
      // The first entry of the month opens its period.
      await db.uow.transaction((manager) => entries.createWithManager(manager, entry, organizationId, { actorUserId: ACTOR }));
      await db.uow.transaction(async (manager) => {
        const asked = jest.spyOn(manager.queryRunner as NonNullable<typeof manager.queryRunner>, 'query');
        const posted = await entries.createWithManager(manager, entry, organizationId, { actorUserId: ACTOR });
        expect(posted.status).toBe(JournalEntryStatus.POSTED);
        const locks = asked.mock.calls.filter(([sql]) => /accounting_periods[\s\S]*FOR SHARE/i.test(String(sql)));
        asked.mockRestore();
        expect(locks).toHaveLength(1);
        await expect(
          db.admin.transaction(async (closing) => {
            await closing.query(`SET LOCAL lock_timeout = '200ms'`);
            await closing.query(`UPDATE accounting_periods SET status = 'CLOSED' WHERE organization_id = $1`, [organizationId]);
          }),
        ).rejects.toThrow(/lock timeout/);
      });
    }));

  it('waits for a close under way, and then finds the period closed (GL-04)', () =>
    db.asTenant(organizationId, async () => {
      const closing = db.admin.createQueryRunner();
      await closing.startTransaction();
      try {
        await closing.query(`UPDATE accounting_periods SET status = 'CLOSED' WHERE organization_id = $1`, [organizationId]);
        const posting = db.uow.transaction((manager) => entries.createWithManager(manager, entry, organizationId, { actorUserId: ACTOR })).then(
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
    }));

  it('refuses the entry approved after its period closed', () =>
    db.asTenant(organizationId, async () => {
      const composed = await db.uow.transaction((manager) => entries.createWithManager(manager, entry, organizationId, { actorUserId: ACTOR }));
      // As one that waits for its approval is kept: a fixture only the schema owner can write past the
      // immutability triggers, never the application.
      await db.admin.transaction(async (manager) => {
        await manager.query(`SET LOCAL session_replication_role = replica`);
        await manager.query(`UPDATE journal_entries SET status = 'Pending Approval', entry_number = NULL, posted_at = NULL WHERE id = $1`, [composed.id]);
      });
      const pending = await db.uow.getRepository(JournalEntry).findOneOrFail({ where: { id: composed.id }, relations: ['lines'] });
      await setPeriod('CLOSED');
      try {
        await expect(db.uow.transaction((manager) => entries.postApproved(manager, pending, organizationId, ACTOR))).rejects.toMatchObject({
          response: expect.objectContaining({ message: 'accounting.transaction_date_falls_accounting_period_name' }),
        });
      } finally {
        await setPeriod('OPEN');
      }
      await expect(db.uow.transaction((manager) => entries.postApproved(manager, pending, organizationId, ACTOR))).resolves.toMatchObject({ status: JournalEntryStatus.POSTED });
    }));

  afterAll(() => db?.close());
});
