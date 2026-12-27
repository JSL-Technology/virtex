import { numberSeriesFor } from '../shared/number-series/number-series.testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { testExchangeRateResolver } from '../currencies/exchange-rate-resolver.testing';
import { ExchangeRate } from '../currencies/entities/exchange-rate.entity';
import { Organization } from '../organizations/entities/organization.entity';
import { OrganizationSettings } from '../organizations/entities/organization-settings.entity';
import { Ledger } from '../accounting/entities/ledger.entity';
import { Journal } from './entities/journal.entity';
import { Account } from '../chart-of-accounts/entities/account.entity';
import { AccountCategory, AccountNature, AccountType } from '../chart-of-accounts/enums/account-enums';
import { JournalEntry } from './entities/journal-entry.entity';
import { JournalEntryLine } from './entities/journal-entry-line.entity';
import { JournalEntryAttachment } from './entities/journal-entry-attachment.entity';
import { JournalEntriesService } from './journal-entries.service';
import { JournalEntryNumberingService } from './journal-entry-numbering.service';
import { AuditTrailService } from '../audit/audit.service';
import { ChangeAuditAdapter } from '../audit/access-audit.adapter';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { CreateJournalEntryDto, CreateJournalEntryLineDto } from './dto/create-journal-entry.dto';
import {
  AppRoleHarness,
  describeWithDb,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * A line that states its own currency (audit 2026-11-07, FIN-JE-01; pattern SP-04).
 *
 * `{debit: 100, currencyCode: 'USD', foreignCurrencyDebit: 1, exchangeRate: 999}` was stored as
 * sent: one dollar at 999 booked as 100 pesos, a dollar balance the revaluation then restated. The
 * entry-level rate was already held to the published quote; the per-line one was not held to
 * anything, not even to its own arithmetic.
 */
describeWithDb('journal entry lines in their own currency', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let entries: JournalEntriesService;
  let organizationId: string;
  let journalId: string;
  let bankUsd: string;
  let bankDop: string;
  // A currency code of its own, so the quote this suite writes is not read by another suite.
  const FOREIGN = `Q${Math.random().toString(36).slice(2, 4).toUpperCase()}`;
  // One of letters only, for an account locked to it: an account's currency is three letters.
  const letter = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
  const LOCKED = `Q${letter()}${letter()}`;
  const DATE = '2026-06-10';
  const ACTOR = '55555555-5555-4555-8555-555555555555';

  beforeAll(async () => {
    db = await openAppRoleHarness();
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
      new ChangeAuditAdapter(new AuditTrailService(db.uow.getRepository(AuditLog))),
      testExchangeRateResolver(db.uow),
    );
    for (const code of [FOREIGN, LOCKED]) {
      await db.admin.getRepository(ExchangeRate).save({
        fromCurrency: code,
        toCurrency: 'DOP',
        rate: 58.5,
        date: new Date(`${DATE}T00:00:00.000Z`),
      });
    }
  });

  afterAll(async () => {
    await db.admin.getRepository(ExchangeRate).delete({ fromCurrency: FOREIGN });
    await db.admin.getRepository(ExchangeRate).delete({ fromCurrency: LOCKED });
    await db?.close();
  });

  beforeEach(async () => {
    const org = await db.admin.getRepository(Organization).save(
      db.uow.getRepository(Organization).create({
        country: 'DO',
        legalName: `Divisa ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timezone: 'America/Santo_Domingo',
      }),
    );
    organizationId = org.id;
    await db.admin.getRepository(Ledger).save(
      db.uow.getRepository(Ledger).create({ organizationId, name: 'Principal', currency: 'DOP', isDefault: true, isActive: true }),
    );
    const [journal] = await db.admin.getRepository(Journal).save([
      { organizationId, code: 'GENERAL', name: 'Diario general', type: 'GENERAL' as const },
    ]);
    journalId = journal.id;
    const make = async (code: string) =>
      (
        await db.admin.getRepository(Account).save(
          db.uow.getRepository(Account).create({
            organizationId,
            code,
            name: { es: code },
            type: AccountType.ASSET,
            category: AccountCategory.CURRENT_ASSET,
            nature: AccountNature.DEBIT,
            isPostable: true,
            isActive: true,
          }),
        )
      ).id;
    bankUsd = await make('1102');
    bankDop = await make('1101');
    await db.admin.getRepository(OrganizationSettings).save(
      db.uow.getRepository(OrganizationSettings).create({ organizationId, baseCurrency: 'DOP' }),
    );
  });

  afterEach(async () => {
    await db.admin.getRepository(Organization).delete({ id: organizationId });
  });

  /** A transfer from the peso account into the dollar one: the dollar line states its currency. */
  const transfer = (usdLine: Partial<CreateJournalEntryLineDto>, pesos: number, system = false) =>
    entries.create(
      {
        date: DATE,
        description: 'Compra de dólares',
        journalId,
        lines: [
          { accountId: bankUsd, debit: pesos, credit: 0, ...usdLine },
          { accountId: bankDop, debit: 0, credit: pesos },
        ],
      } as CreateJournalEntryDto,
      organizationId,
      { actorUserId: ACTOR, ...(system ? { systemReason: 'Prueba' } : {}) } as never,
    );

  const usdLineOf = async (entry: JournalEntry) =>
    db.uow.getRepository(JournalEntryLine).findOneByOrFail({ journalEntry: { id: entry.id }, accountId: bankUsd });

  it('refuses one dollar at 999 booked as 100 pesos: the line does not add up', () =>
    db.asTenant(organizationId, async () => {
      await expect(
        transfer({ currencyCode: FOREIGN, foreignCurrencyDebit: 1, exchangeRate: 999 }, 100),
      ).rejects.toMatchObject({ messageKey: 'journal_entries.line_currency_amount_inconsistent' });
    }));

  it('refuses a rate that adds up but is far from the published quote', () =>
    db.asTenant(organizationId, async () => {
      // 1 × 999 = 999: arithmetic right, rate invented. 58.50 was published for the day.
      await expect(
        transfer({ currencyCode: FOREIGN, foreignCurrencyDebit: 1, exchangeRate: 999 }, 999),
      ).rejects.toMatchObject({ messageKey: 'currencies.stated_rate_requested_deviates_too_far' });
      // …and the same with no rate stated: the implied rate, 999, is what is checked.
      await expect(
        transfer({ currencyCode: FOREIGN, foreignCurrencyDebit: 1 }, 999),
      ).rejects.toMatchObject({ messageKey: 'currencies.stated_rate_requested_deviates_too_far' });
    }));

  it('accepts the bank rate within the tolerance, and records the rate implied when none is stated', () =>
    db.asTenant(organizationId, async () => {
      const stated = await transfer({ currencyCode: FOREIGN, foreignCurrencyDebit: 100, exchangeRate: 58.8 }, 5_880);
      expect(await usdLineOf(stated)).toMatchObject({ debit: 5_880, foreignCurrencyDebit: 100, exchangeRate: 58.8 });

      const implied = await transfer({ currencyCode: FOREIGN, foreignCurrencyDebit: 100 }, 5_855);
      expect(await usdLineOf(implied)).toMatchObject({ foreignCurrencyDebit: 100, exchangeRate: 58.55 });
    }));

  it('refuses the document amount on the other side of the ledger amount', () =>
    db.asTenant(organizationId, async () => {
      await expect(
        transfer({ currencyCode: FOREIGN, foreignCurrencyCredit: 100, exchangeRate: 58.5 }, 5_850),
      ).rejects.toMatchObject({ messageKey: 'journal_entries.line_currency_side_mismatch' });
    }));

  it('lets only the system post a ledger amount with no document amount (a revaluation)', () =>
    db.asTenant(organizationId, async () => {
      await expect(transfer({ currencyCode: FOREIGN, exchangeRate: 58.5 }, 150)).rejects.toMatchObject({
        messageKey: 'journal_entries.line_currency_amount_required',
      });
      const revaluation = await transfer({ currencyCode: FOREIGN, foreignCurrencyDebit: 0, exchangeRate: 58.5 }, 150, true);
      expect(await usdLineOf(revaluation)).toMatchObject({ debit: 150, foreignCurrencyDebit: 0 });
    }));

  /**
   * A reversal undoes the original line by line, at the amounts it had: in the books' currency, each
   * line stating its own. It handed the ledger amounts back under the original's currency, and the
   * engine converted them a second time — 1 000 at 58.50, 58 500 pesos, reversed as 3 422 250 —; and
   * a line on an account locked to a currency lost it, so the reversal could not be posted at all.
   */
  describe('reversed', () => {
    let bankFx: string;
    beforeEach(async () => {
      bankFx = (
        await db.admin.getRepository(Account).save(
          db.uow.getRepository(Account).create({
            organizationId,
            code: '1103',
            name: { es: 'Banco en divisa' },
            type: AccountType.ASSET,
            category: AccountCategory.CURRENT_ASSET,
            nature: AccountNature.DEBIT,
            isPostable: true,
            isActive: true,
            currency: LOCKED,
            fxTreatment: 'REVALUED',
          } as Partial<Account>),
        )
      ).id;
    });
    const linesOf = async (entryId: string) =>
      (await db.uow.getRepository(JournalEntryLine).find({ where: { journalEntry: { id: entryId } } }))
        .map((line) => [line.accountId === bankFx ? 'fx' : 'dop', Number(line.debit), Number(line.credit), line.currencyCode ?? null, Number(line.foreignCurrencyDebit ?? 0), Number(line.foreignCurrencyCredit ?? 0), line.exchangeRate === null || line.exchangeRate === undefined ? null : Number(line.exchangeRate)])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    const reverse = (entryId: string, reversalDate: string) =>
      db.uow.transaction((manager) => entries.createSystemReversal(entryId, organizationId, { reversalDate, reason: 'QA reversión' }, manager));

    it('an entry in a foreign currency comes back at its own amounts and rate — on a later day too', () =>
      db.asTenant(organizationId, async () => {
        const original = await db.uow.transaction((manager) =>
          entries.createWithManager(
            manager,
            {
              date: DATE,
              description: 'Compra en divisa',
              journalId,
              currencyCode: LOCKED,
              exchangeRate: 58.5,
              lines: [
                { accountId: bankFx, debit: 1_000, credit: 0 },
                { accountId: bankDop, debit: 0, credit: 1_000 },
              ],
            } as unknown as CreateJournalEntryDto,
            organizationId,
            { actorUserId: ACTOR, systemReason: 'Prueba' } as never,
          ),
        );
        expect(await linesOf(original.id)).toEqual([
          ['dop', 0, 58_500, LOCKED, 0, 1_000, 58.5],
          ['fx', 58_500, 0, LOCKED, 1_000, 0, 58.5],
        ]);
        // A month later, with no quote for that day: what is undone is what was done.
        const reversal = await reverse(original.id, '2026-07-20');
        expect(await linesOf(reversal.id)).toEqual([
          ['dop', 58_500, 0, LOCKED, 1_000, 0, 58.5],
          ['fx', 0, 58_500, LOCKED, 0, 1_000, 58.5],
        ]);
        const [{ foreign }] = await db.admin.query<Array<{ foreign: string }>>(
          `SELECT COALESCE(SUM(l."foreign_currency_debit" - l."foreign_currency_credit"), 0)::text AS foreign
             FROM "journal_entry_lines" l JOIN "journal_entries" e ON e."id" = l."journal_entry_id"
            WHERE e."organization_id" = $1 AND l."account_id" = $2`,
          [organizationId, bankFx],
        );
        expect(Number(foreign)).toBe(0);
      }));

    it('a line in its own currency, on an account locked to it, is reversed in that currency', () =>
      db.asTenant(organizationId, async () => {
        const original = await db.uow.transaction((manager) =>
          entries.createWithManager(
            manager,
            {
              date: DATE,
              description: 'Compra de divisa',
              journalId,
              lines: [
                { accountId: bankFx, debit: 5_850, credit: 0, currencyCode: LOCKED, foreignCurrencyDebit: 100, exchangeRate: 58.5 },
                { accountId: bankDop, debit: 0, credit: 5_850 },
              ],
            } as unknown as CreateJournalEntryDto,
            organizationId,
            { actorUserId: ACTOR, systemReason: 'Prueba' } as never,
          ),
        );
        const reversal = await reverse(original.id, DATE);
        expect(await linesOf(reversal.id)).toEqual([
          ['dop', 5_850, 0, null, 0, 0, null],
          ['fx', 0, 5_850, LOCKED, 0, 100, 58.5],
        ]);
      }));
  });

  it('holds a line in the books currency to the same amount', () =>
    db.asTenant(organizationId, async () => {
      await expect(
        transfer({ currencyCode: 'DOP', foreignCurrencyDebit: 90 }, 100),
      ).rejects.toMatchObject({ messageKey: 'journal_entries.line_currency_base_amount_mismatch' });
    }));
});
