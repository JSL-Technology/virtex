import { ledgerPostingFor } from '../journal-entries/contracts/ledger-posting.testing';
import { numberSeriesFor } from '../shared/number-series/number-series.testing';
import { JournalQueryService } from '../journal-entries/services/journal-query.service';
import { ExchangeRateResolver } from '../currencies/exchange-rate-resolver.service';
import { testExchangeRateResolver } from '../currencies/exchange-rate-resolver.testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Organization } from '../organizations/entities/organization.entity';
import { Ledger } from '../accounting/entities/ledger.entity';
import { Journal } from '../journal-entries/entities/journal.entity';
import { Account } from '../chart-of-accounts/entities/account.entity';
import {
  AccountCategory,
  AccountNature,
  AccountRole,
  AccountType,
} from '../chart-of-accounts/enums/account-enums';
import {
  AccountingPeriod,
  PeriodStatus,
} from '../accounting/entities/accounting-period.entity';
import { JournalEntry } from '../journal-entries/entities/journal-entry.entity';
import { JournalEntryAttachment } from '../journal-entries/entities/journal-entry-attachment.entity';
import { JournalEntryLine } from '../journal-entries/entities/journal-entry-line.entity';
import { JournalEntriesService } from '../journal-entries/journal-entries.service';
import { JournalEntryNumberingService } from '../journal-entries/journal-entry-numbering.service';
import { AuditTrailService } from '../audit/audit.service';
import { ChangeAuditAdapter } from '../audit/access-audit.adapter';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { AccountBalancesService } from '../chart-of-accounts/account-balances.service';
import { BankAccount, BankAccountType } from '../treasury/entities/bank-account.entity';
import { ReconciliationService } from './reconciliation.service';
import { CsvParserService } from './parsers/csv-parser.service';
import { BankStatement, StatementStatus } from './entities/bank-statement.entity';
import { BankTransaction, TransactionStatus } from './entities/bank-transaction.entity';
import { ReconciliationMatch } from './entities/reconciliation-match.entity';
import { ReconciliationRule, RuleAction, RuleConditionField, RuleConditionOperator, RuleDirection } from './entities/reconciliation-rule.entity';
import { inspectedFile } from '../common/uploads/testing/inspected-file';
import {
  AppRoleHarness,
  describeWithDb,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { stateTestBooksCurrency } from '../organizations/contracts/organization-settings.testing';

/**
 * Bank reconciliation.
 *
 * The first assertion below is the one the audit was written for: the module used to **post a new
 * journal entry** for every rule match and then reconcile the statement line against the line it
 * had just created, double-counting every receipt and payment the bank confirmed. The rest cover
 * what a reconciliation is actually made of and none of which existed: many-to-many matching, the
 * balance proof, closure, and the tenant boundary on the ledger line being cleared.
 */
describeWithDb('bank reconciliation', () => {
  jest.setTimeout(180_000);

  let db: AppRoleHarness;
  let reconciliation: ReconciliationService;
  let entries: JournalEntriesService;

  let organizationId: string;
  let ledgerId: string;
  let bankAccountId: string;
  let journalId: string;
  const account: Record<string, string> = {};

  const ACTOR = '44444444-4444-4444-8444-444444444444';

  beforeAll(async () => {
    db = await openAppRoleHarness();

    const audit = new AuditTrailService(db.uow.getRepository(AuditLog));
    const balances = new AccountBalancesService(db.uow);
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
      new ChangeAuditAdapter(audit),
      testExchangeRateResolver(db.uow),
    );

    reconciliation = new ReconciliationService(
      db.uow.getRepository(BankStatement),
      db.uow.getRepository(BankTransaction),
      db.uow.getRepository(ReconciliationRule),
      new CsvParserService(),
      ledgerPostingFor(db.uow, entries),
      balances,
      // La superficie de lectura de asientos (B-03/B-04): la conciliación dejó de consultar las
      // tablas de asientos directamente. El spec se quedó con la firma anterior y dejó de
      // compilar, así que la conciliación bancaria no se ha probado desde septiembre.
      new JournalQueryService(db.uow),
      db.uow,
    );
  });

  afterAll(async () => {
    await db?.close();
  });

  beforeEach(async () => {
    const org = await db.admin.getRepository(Organization).save(
      db.uow.getRepository(Organization).create({
        country: 'DO',
        legalName: `REC ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timezone: 'America/Santo_Domingo',
      }),
    );
    organizationId = org.id;
    await stateTestBooksCurrency(db.uow, organizationId, 'DOP');

    const ledger = await db.admin.getRepository(Ledger).save(
      db.uow.getRepository(Ledger).create({
        organizationId,
        name: 'Principal',
        currency: 'DOP',
        isDefault: true,
        isActive: true,
      }),
    );
    ledgerId = ledger.id;

    const journals = await db.admin.getRepository(Journal).save([
      { organizationId, code: 'BANCOS', name: 'Bancos', type: 'BANK' as const },
      { organizationId, code: 'CONCIL', name: 'Conciliación', type: 'GENERAL' as const },
    ]);
    journalId = journals[0].id;

    const make = async (
      key: string,
      code: string,
      type: AccountType,
      category: AccountCategory,
      nature: AccountNature,
      systemRole: AccountRole | null = null,
    ) => {
      const saved = await db.admin.getRepository(Account).save(
        db.uow.getRepository(Account).create({
          organizationId,
          code,
          name: { es: code },
          type,
          category,
          nature,
          systemRole,
          isPostable: true,
          isActive: true,
        }),
      );
      account[key] = saved.id;
    };

    await make('bank', '1102', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT, AccountRole.BANK);
    await make('receivable', '1103', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT);
    await make('fees', '5210', AccountType.EXPENSE, AccountCategory.OPERATING_EXPENSE, AccountNature.DEBIT);

    await db.admin.getRepository(AccountingPeriod).save([
      { organizationId, name: 'Marzo 2026', startDate: '2026-03-01' as unknown as Date, endDate: '2026-03-31' as unknown as Date, status: PeriodStatus.OPEN },
    ]);

    const bankAccount = await db.admin.getRepository(BankAccount).save(
      db.uow.getRepository(BankAccount).create({
        organizationId,
        name: 'Popular corriente',
        accountNumber: `790${Date.now()}`.slice(0, 20),
        accountType: BankAccountType.CHECKING,
        currencyCode: 'DOP',
        glAccountId: account['bank'],
      }),
    );
    bankAccountId = bankAccount.id;
  });

  afterEach(async () => {
    await db.admin
      .getRepository(Organization)
      .delete({ id: organizationId });
  });

  // ── helpers ────────────────────────────────────────────────────────────────

  /** Post `amount` into (positive) or out of (negative) the bank account. */
  const postToBank = async (date: string, amount: number, description: string) => {
    const entry = await db.uow.transaction((manager) =>
      entries.createWithManager(
        manager,
        {
          date,
          description,
          journalId,
          lines: [
            {
              accountId: account['bank'],
              debit: amount > 0 ? amount : 0,
              credit: amount < 0 ? -amount : 0,
              description,
              valuations: [
                {
                  ledgerId,
                  debit: amount > 0 ? amount : 0,
                  credit: amount < 0 ? -amount : 0,
                },
              ],
            },
            {
              accountId: account['receivable'],
              debit: amount < 0 ? -amount : 0,
              credit: amount > 0 ? amount : 0,
              description,
              valuations: [
                {
                  ledgerId,
                  debit: amount < 0 ? -amount : 0,
                  credit: amount > 0 ? amount : 0,
                },
              ],
            },
          ],
        } as never,
        organizationId,
        { actorUserId: ACTOR, systemReason: 'test' },
      ),
    );
    const line = entry.lines.find((candidate) => candidate.accountId === account['bank']);
    return { entry, lineId: line!.id };
  };

  const importCsv = async (body: string, overrides: Record<string, unknown> = {}): Promise<BankStatement> =>
    reconciliation.importStatement(
      await inspectedFile('statementImport', 'estado.csv', body),
      {
        bankAccountId,
        startDate: '2026-03-01',
        endDate: '2026-03-31',
        startingBalance: 0,
        endingBalance: 0,
        dateColumn: 'Fecha',
        descriptionColumn: 'Concepto',
        debitColumn: 'Entrada',
        creditColumn: 'Salida',
        dateFormat: 'dd/MM/yyyy',
        decimalSeparator: '.',
        ...overrides,
      } as never,
      organizationId,
      ACTOR,
    );

  const CSV_ONE_DEPOSIT = [
    'Fecha,Concepto,Entrada,Salida',
    '05/03/2026,Deposito cliente Perez,10000.00,',
  ].join('\n');

  // ── import ─────────────────────────────────────────────────────────────────

  describe('import', () => {
    it('loads the statement against a bank account, not a control account', () =>
      db.asTenant(organizationId, async () => {
        const statement = await importCsv(CSV_ONE_DEPOSIT, { endingBalance: 10_000 });

        expect(statement.bankAccountId).toBe(bankAccountId);
        expect(statement.status).toBe(StatementStatus.IMPORTED);
        expect(statement.transactions).toHaveLength(1);
        expect(statement.transactions[0]).toMatchObject({
          date: '2026-03-05',
          debit: 10_000,
          credit: 0,
          status: TransactionStatus.UNMATCHED,
        });
      }));

    it('refuses the same file twice', () =>
      db.asTenant(organizationId, async () => {
        await importCsv(CSV_ONE_DEPOSIT, { endingBalance: 10_000 });
        await expect(importCsv(CSV_ONE_DEPOSIT, { endingBalance: 10_000 })).rejects.toThrow();
      }));

    it('records why an import failed rather than reporting success', () =>
      db.asTenant(organizationId, async () => {
        await expect(
          importCsv(
            ['Fecha,Concepto,Entrada,Salida', 'ayer,Deposito,10000.00,'].join('\n'),
          ),
        ).rejects.toThrow();

        const failed = await db.uow
          .getRepository(BankStatement)
          .findOneByOrFail({ organizationId });
        expect(failed.status).toBe(StatementStatus.FAILED);
        expect(failed.importError).toContain('INVALID_DATE');
      }));

    it('refuses transactions outside the statement range', () =>
      db.asTenant(organizationId, async () => {
        await expect(
          importCsv(
            ['Fecha,Concepto,Entrada,Salida', '05/04/2026,Deposito,10000.00,'].join('\n'),
          ),
        ).rejects.toThrow();
      }));

    it('refuses a bank account belonging to another tenant', () =>
      db.asTenant(organizationId, async () => {
        const other = await db.admin.getRepository(Organization).save(
          db.uow.getRepository(Organization).create({
            country: 'DO',
            legalName: `REC other ${Date.now()}`,
            timezone: 'America/Santo_Domingo',
          }),
        );
        await stateTestBooksCurrency(db.uow, other.id, 'DOP');
        await expect(
          reconciliation.importStatement(
            await inspectedFile('statementImport', 'ajeno.csv', CSV_ONE_DEPOSIT),
            {
              bankAccountId,
              startDate: '2026-03-01',
              endDate: '2026-03-31',
              startingBalance: 0,
              endingBalance: 10_000,
              dateColumn: 'Fecha',
              descriptionColumn: 'Concepto',
              debitColumn: 'Entrada',
              creditColumn: 'Salida',
              dateFormat: 'dd/MM/yyyy',
            } as never,
            other.id,
            ACTOR,
          ),
        ).rejects.toThrow();
        await db.admin.getRepository(Organization).delete({ id: other.id });
      }));
  });

  // ── the double-counting bug ────────────────────────────────────────────────

  describe('rules', () => {
    it('does not post a second entry for a movement the ledger already carries', () =>
      db.asTenant(organizationId, async () => {
        await postToBank('2026-03-05', 10_000, 'Cobro cliente Perez');

        await reconciliation.createRule(
          {
            name: 'Depósitos de clientes',
            conditionField: RuleConditionField.DESCRIPTION,
            conditionOperator: RuleConditionOperator.CONTAINS,
            conditionValue: 'deposito',
            action: RuleAction.MATCH_EXISTING,
          } as never,
          organizationId,
        );

        const before = await db.uow
          .getRepository(JournalEntry)
          .count({ where: { organizationId } });

        const statement = await importCsv(CSV_ONE_DEPOSIT, { endingBalance: 10_000 });

        const after = await db.uow
          .getRepository(JournalEntry)
          .count({ where: { organizationId } });

        // The old implementation posted an entry per rule match. One deposit, recorded once, would
        // have become two: cash 20,000 against a real balance of 10,000.
        expect(after).toBe(before);

        const transactions = await db.uow
          .getRepository(BankTransaction)
          .find({ where: { statementId: statement.id } });
        expect(transactions[0].status).toBe(TransactionStatus.MATCHED);
      }));

    it('posts the entry the books are missing for a charge the bank originated', () =>
      db.asTenant(organizationId, async () => {
        await reconciliation.createRule(
          {
            name: 'Comisiones bancarias',
            conditionField: RuleConditionField.DESCRIPTION,
            conditionOperator: RuleConditionOperator.CONTAINS,
            conditionValue: 'comision',
            direction: RuleDirection.MONEY_OUT,
            action: RuleAction.CREATE_ENTRY,
            targetAccountId: account['fees'],
          } as never,
          organizationId,
        );

        const statement = await importCsv(
          ['Fecha,Concepto,Entrada,Salida', '31/03/2026,Comision por mantenimiento,,350.00'].join(
            '\n',
          ),
          { endingBalance: -350 },
        );

        const balances = new AccountBalancesService(db.uow);
        const all = await balances.balancesAsOf({
          organizationId,
          ledgerId,
          asOf: '2026-03-31',
        });
        expect(all.get(account['bank'])).toBe(-350);
        expect(all.get(account['fees'])).toBe(350);

        const transactions = await db.uow
          .getRepository(BankTransaction)
          .find({ where: { statementId: statement.id } });
        expect(transactions[0].status).toBe(TransactionStatus.MATCHED);
      }));

    it('reverses the entry a rule posted when its match is undone (REC-05)', () =>
      db.asTenant(organizationId, async () => {
        await reconciliation.createRule(
          {
            name: 'Comisiones bancarias',
            conditionField: RuleConditionField.DESCRIPTION,
            conditionOperator: RuleConditionOperator.CONTAINS,
            conditionValue: 'comision',
            direction: RuleDirection.MONEY_OUT,
            action: RuleAction.CREATE_ENTRY,
            targetAccountId: account['fees'],
          } as never,
          organizationId,
        );
        const statement = await importCsv(
          ['Fecha,Concepto,Entrada,Salida', '31/03/2026,Comision por mantenimiento,,350.00'].join('\n'),
          { endingBalance: -350 },
        );
        const [match] = await db.uow
          .getRepository(ReconciliationMatch)
          .find({ where: { statementId: statement.id } });

        await reconciliation.unmatch(match.id, organizationId);

        // The fee the rule booked is reversed with the match: nothing is left expensed for a bank
        // line that is no longer explained by anything.
        const balances = new AccountBalancesService(db.uow);
        const all = await balances.balancesAsOf({ organizationId, ledgerId, asOf: '2099-12-31' });
        expect(all.get(account['fees']) ?? 0).toBe(0);
        expect(all.get(account['bank']) ?? 0).toBe(0);
        const transactions = await db.uow
          .getRepository(BankTransaction)
          .find({ where: { statementId: statement.id } });
        expect(transactions[0].status).toBe(TransactionStatus.UNMATCHED);
      }));

    it('will not create an entry when a candidate already exists, whatever the rule says', () =>
      db.asTenant(organizationId, async () => {
        await postToBank('2026-03-31', -350, 'Comisión bancaria ya registrada');

        await reconciliation.createRule(
          {
            name: 'Comisiones bancarias',
            conditionField: RuleConditionField.DESCRIPTION,
            conditionOperator: RuleConditionOperator.CONTAINS,
            conditionValue: 'comision',
            action: RuleAction.CREATE_ENTRY,
            targetAccountId: account['fees'],
          } as never,
          organizationId,
        );

        await importCsv(
          ['Fecha,Concepto,Entrada,Salida', '31/03/2026,Comision por mantenimiento,,350.00'].join(
            '\n',
          ),
          { endingBalance: -350 },
        );

        const balances = new AccountBalancesService(db.uow);
        const all = await balances.balancesAsOf({ organizationId, ledgerId, asOf: '2026-03-31' });
        // Matched against the existing line, not doubled.
        expect(all.get(account['bank'])).toBe(-350);
        expect(all.get(account['fees']) ?? 0).toBe(0);
      }));

    it('refuses a CREATE_ENTRY rule with no target account', () =>
      db.asTenant(organizationId, async () => {
        await expect(
          reconciliation.createRule(
            {
              name: 'Sin cuenta',
              conditionField: RuleConditionField.DESCRIPTION,
              conditionOperator: RuleConditionOperator.CONTAINS,
              conditionValue: 'x',
              action: RuleAction.CREATE_ENTRY,
            } as never,
            organizationId,
          ),
        ).rejects.toThrow();
      }));

    it('refuses a target account from another tenant', () =>
      db.asTenant(organizationId, async () => {
        const other = await db.admin.getRepository(Organization).save(
          db.uow.getRepository(Organization).create({
            country: 'DO',
            legalName: `REC other ${Date.now()}`,
            timezone: 'America/Santo_Domingo',
          }),
        );
        await stateTestBooksCurrency(db.uow, other.id, 'DOP');
        const foreign = await db.admin.getRepository(Account).save(
          db.uow.getRepository(Account).create({
            organizationId: other.id,
            code: '5210',
            name: { es: 'Comisiones ajenas' },
            type: AccountType.EXPENSE,
            category: AccountCategory.OPERATING_EXPENSE,
            nature: AccountNature.DEBIT,
            isPostable: true,
            isActive: true,
          }),
        );

        await expect(
          reconciliation.createRule(
            {
              name: 'Cuenta ajena',
              conditionField: RuleConditionField.DESCRIPTION,
              conditionOperator: RuleConditionOperator.CONTAINS,
              conditionValue: 'x',
              action: RuleAction.CREATE_ENTRY,
              targetAccountId: foreign.id,
            } as never,
            organizationId,
          ),
        ).rejects.toThrow();

        await db.admin.getRepository(Organization).delete({ id: other.id });
      }));
  });

  // ── matching ───────────────────────────────────────────────────────────────

  describe('matching', () => {
    it('clears several ledger lines against one deposit', () =>
      db.asTenant(organizationId, async () => {
        const a = await postToBank('2026-03-04', 4_000, 'Cheque 1001');
        const b = await postToBank('2026-03-04', 6_000, 'Cheque 1002');

        const statement = await importCsv(
          ['Fecha,Concepto,Entrada,Salida', '05/03/2026,Deposito multiple,10000.00,'].join('\n'),
          { endingBalance: 10_000 },
        );
        // The automatic pass leaves it alone: no single line explains 10,000.
        expect(statement.transactions[0].status).toBe(TransactionStatus.UNMATCHED);

        const suggestions = await reconciliation.suggestMatches(statement.id, organizationId);
        expect(suggestions[0].candidates).toHaveLength(0);
        expect(suggestions[0].candidateGroups[0].journalEntryLineIds.sort()).toEqual(
          [a.lineId, b.lineId].sort(),
        );

        const match = await reconciliation.confirmMatch(
          {
            statementId: statement.id,
            bankTransactionIds: [statement.transactions[0].id],
            journalEntryLineIds: [a.lineId, b.lineId],
          } as never,
          organizationId,
          ACTOR,
        );

        expect(match.amount).toBe(10_000);
        const lines = await db.uow
          .getRepository(JournalEntryLine)
          .findBy({ id: a.lineId });
        expect(lines[0].isReconciled).toBe(true);
        expect(lines[0].reconciledAt).toBeInstanceOf(Date);
      }));

    it('refuses a match whose two sides do not agree', () =>
      db.asTenant(organizationId, async () => {
        const a = await postToBank('2026-03-04', 4_000, 'Cheque 1001');
        const statement = await importCsv(
          ['Fecha,Concepto,Entrada,Salida', '05/03/2026,Deposito multiple,10000.00,'].join('\n'),
          { endingBalance: 10_000 },
        );

        await expect(
          reconciliation.confirmMatch(
            {
              statementId: statement.id,
              bankTransactionIds: [statement.transactions[0].id],
              journalEntryLineIds: [a.lineId],
            } as never,
            organizationId,
            ACTOR,
          ),
        ).rejects.toThrow();
      }));

    it("refuses to touch another tenant's ledger line", () =>
      db.asTenant(organizationId, async () => {
        const other = await db.admin.getRepository(Organization).save(
          db.uow.getRepository(Organization).create({
            country: 'DO',
            legalName: `REC other ${Date.now()}`,
            timezone: 'America/Santo_Domingo',
          }),
        );
        await stateTestBooksCurrency(db.uow, other.id, 'DOP');
        const otherLedger = await db.admin.getRepository(Ledger).save(
          db.uow.getRepository(Ledger).create({
            organizationId: other.id,
            name: 'Principal',
            currency: 'DOP',
            isDefault: true,
            isActive: true,
          }),
        );
        const otherJournal = await db.admin
          .getRepository(Journal)
          .save({ organizationId: other.id, code: 'BANCOS', name: 'Bancos', type: 'BANK' as const });
        const otherAccounts = await db.admin.getRepository(Account).save([
          {
            organizationId: other.id,
            code: '1102',
            name: { es: 'Banco ajeno' },
            type: AccountType.ASSET,
            category: AccountCategory.CURRENT_ASSET,
            nature: AccountNature.DEBIT,
            isPostable: true,
            isActive: true,
          },
          {
            organizationId: other.id,
            code: '4101',
            name: { es: 'Ingresos ajenos' },
            type: AccountType.REVENUE,
            category: AccountCategory.OPERATING_REVENUE,
            nature: AccountNature.CREDIT,
            isPostable: true,
            isActive: true,
          },
        ]);
        await db.admin.getRepository(AccountingPeriod).save({
          organizationId: other.id,
          name: 'Marzo 2026',
          startDate: '2026-03-01' as unknown as Date,
          endDate: '2026-03-31' as unknown as Date,
          status: PeriodStatus.OPEN,
        });

        // The other company's entry is posted in its own unit of work, as its own request would.
        const foreignEntry = await db.asTenant(other.id, (uow) => uow.transaction((manager) =>
          entries.createWithManager(
            manager,
            {
              date: '2026-03-05',
              description: 'Cobro ajeno',
              journalId: otherJournal.id,
              lines: [
                {
                  accountId: otherAccounts[0].id,
                  debit: 10_000,
                  credit: 0,
                  valuations: [{ ledgerId: otherLedger.id, debit: 10_000, credit: 0 }],
                },
                {
                  accountId: otherAccounts[1].id,
                  debit: 0,
                  credit: 10_000,
                  valuations: [{ ledgerId: otherLedger.id, debit: 0, credit: 10_000 }],
                },
              ],
            } as never,
            other.id,
            { actorUserId: ACTOR, systemReason: 'test' },
          ),
        ));
        const foreignLineId = foreignEntry.lines.find(
          (line) => line.accountId === otherAccounts[0].id,
        )!.id;

        const statement = await importCsv(CSV_ONE_DEPOSIT, { endingBalance: 10_000 });

        // The old `matchTransactions` loaded the line by id alone and wrote `isReconciled = true`.
        await expect(
          reconciliation.confirmMatch(
            {
              statementId: statement.id,
              bankTransactionIds: [statement.transactions[0].id],
              journalEntryLineIds: [foreignLineId],
            } as never,
            organizationId,
            ACTOR,
          ),
        ).rejects.toThrow();

        // Read back from outside both companies: from this one, RLS hides the line.
        const untouched = await db.admin
          .getRepository(JournalEntryLine)
          .findOneByOrFail({ id: foreignLineId });
        expect(untouched.isReconciled).toBe(false);

        await db.admin.getRepository(Organization).delete({ id: other.id });
      }));

    it('refuses to clear the same ledger line twice', () =>
      db.asTenant(organizationId, async () => {
        const a = await postToBank('2026-03-05', 10_000, 'Cobro cliente');
        const statement = await importCsv(
          [
            'Fecha,Concepto,Entrada,Salida',
            '05/03/2026,Deposito uno,10000.00,',
            '06/03/2026,Deposito dos,10000.00,',
          ].join('\n'),
          { endingBalance: 20_000 },
        );

        const unmatched = statement.transactions.filter(
          (transaction) => transaction.status === TransactionStatus.UNMATCHED,
        );
        // One was auto-matched (a single exact candidate); the other has nothing left to take.
        expect(unmatched).toHaveLength(1);

        await expect(
          reconciliation.confirmMatch(
            {
              statementId: statement.id,
              bankTransactionIds: [unmatched[0].id],
              journalEntryLineIds: [a.lineId],
            } as never,
            organizationId,
            ACTOR,
          ),
        ).rejects.toThrow();
      }));

    it('undoes a match and puts both sides back', () =>
      db.asTenant(organizationId, async () => {
        const a = await postToBank('2026-03-05', 10_000, 'Cobro cliente');
        const statement = await importCsv(CSV_ONE_DEPOSIT, { endingBalance: 10_000 });

        const matches = await reconciliation.listMatches(statement.id, organizationId);
        expect(matches).toHaveLength(1);

        await reconciliation.unmatch(matches[0].id, organizationId);

        const line = await db.uow
          .getRepository(JournalEntryLine)
          .findOneByOrFail({ id: a.lineId });
        expect(line.isReconciled).toBe(false);
        expect(line.reconciledAt).toBeNull();

        const transaction = await db.uow
          .getRepository(BankTransaction)
          .findOneByOrFail({ statementId: statement.id });
        expect(transaction.status).toBe(TransactionStatus.UNMATCHED);
        expect(transaction.matchId).toBeNull();
      }));
  });

  // ── the proof ──────────────────────────────────────────────────────────────

  describe('the balance proof', () => {
    it('reports a deposit in transit as an outstanding item and refuses to close', () =>
      db.asTenant(organizationId, async () => {
        // Recorded in the books on the 30th; the bank only shows it in April.
        await postToBank('2026-03-05', 10_000, 'Cobro cliente');
        await postToBank('2026-03-30', 2_500, 'Cobro en tránsito');

        const statement = await importCsv(CSV_ONE_DEPOSIT, { endingBalance: 10_000 });

        const summary = await reconciliation.summary(statement.id, organizationId);
        expect(summary.bookBalance).toBe(12_500);
        expect(summary.statementEndingBalance).toBe(10_000);
        expect(summary.outstandingLedgerAmount).toBe(2_500);
        expect(summary.unrecordedStatementAmount).toBe(0);
        expect(summary.adjustedBankBalance).toBe(12_500);
        expect(summary.adjustedBookBalance).toBe(12_500);
        expect(summary.difference).toBe(0);
        expect(summary.isReconciled).toBe(true);
        expect(summary.statementIsInternallyConsistent).toBe(true);

        const closed = await reconciliation.closeStatement(
          statement.id,
          organizationId,
          ACTOR,
        );
        expect(closed.status).toBe(StatementStatus.RECONCILED);
        expect(closed.reconciledByUserId).toBe(ACTOR);
      }));

    it('refuses to close while a statement line is neither matched nor set aside', () =>
      db.asTenant(organizationId, async () => {
        const statement = await importCsv(CSV_ONE_DEPOSIT, { endingBalance: 10_000 });

        const summary = await reconciliation.summary(statement.id, organizationId);
        expect(summary.unrecordedStatementCount).toBe(1);

        await expect(
          reconciliation.closeStatement(statement.id, organizationId, ACTOR),
        ).rejects.toThrow();
      }));

    it("refuses to close a statement that does not add up against its own balances", () =>
      db.asTenant(organizationId, async () => {
        await postToBank('2026-03-05', 10_000, 'Cobro cliente');
        // The bank says it closed at 9,000 after a 10,000 deposit from zero. It cannot have.
        const statement = await importCsv(CSV_ONE_DEPOSIT, { endingBalance: 9_000 });

        const summary = await reconciliation.summary(statement.id, organizationId);
        expect(summary.statementIsInternallyConsistent).toBe(false);
        expect(summary.statementInternalDifference).toBe(1_000);

        await expect(
          reconciliation.closeStatement(statement.id, organizationId, ACTOR),
        ).rejects.toThrow();
      }));

    it('will not match against a closed statement, and reopening restores it', () =>
      db.asTenant(organizationId, async () => {
        await postToBank('2026-03-05', 10_000, 'Cobro cliente');
        const statement = await importCsv(CSV_ONE_DEPOSIT, { endingBalance: 10_000 });
        await reconciliation.closeStatement(statement.id, organizationId, ACTOR);

        const matches = await reconciliation.listMatches(statement.id, organizationId);
        await expect(reconciliation.unmatch(matches[0].id, organizationId)).rejects.toThrow();

        const reopened = await reconciliation.reopenStatement(
          statement.id,
          organizationId,
          ACTOR,
          'Se recibió una nota de débito posterior al cierre.',
        );
        expect(reopened.status).toBe(StatementStatus.IMPORTED);

        // The record of the closing survives the reopening. It used to be nulled on the way through,
        // which deleted the only evidence that the statement had ever been reconciled and by whom —
        // undoing a control by erasing the proof that it was applied.
        expect(reopened.reconciledAt).not.toBeNull();
        expect(reopened.reconciledByUserId).toBe(ACTOR);
        expect(reopened.reopenedAt).not.toBeNull();
        expect(reopened.reopenedByUserId).toBe(ACTOR);
        expect(reopened.reopenReason).toContain('nota de débito');

        await reconciliation.unmatch(matches[0].id, organizationId);
      }));

    it('refuses to reopen without a stated reason', () =>
      db.asTenant(organizationId, async () => {
        await postToBank('2026-03-05', 10_000, 'Cobro cliente');
        const statement = await importCsv(CSV_ONE_DEPOSIT, { endingBalance: 10_000 });
        await reconciliation.closeStatement(statement.id, organizationId, ACTOR);

        await expect(
          reconciliation.reopenStatement(statement.id, organizationId, ACTOR, '   '),
        ).rejects.toMatchObject({ messageKey: 'reconciliation.reopening_closed_reconciliation_requires_stated_reason' });
      }));

    it('lets the tenant be deleted once it has an accounting history', () =>
      db.asTenant(organizationId, async () => {
        await postToBank('2026-03-05', 10_000, 'Cobro cliente');
        const statement = await importCsv(CSV_ONE_DEPOSIT, { endingBalance: 10_000 });
        await reconciliation.closeStatement(statement.id, organizationId, ACTOR);

        // `DELETE FROM organizations` used to fail outright on any tenant that had ever posted an
        // entry: the organization → accounts edge cascaded, accounts → journal_entry_lines did not,
        // and Postgres was blocked by the lines of the accounts it had just removed. Offboarding a
        // customer, or honouring a deletion request, ended in a foreign-key error.
        await expect(
          db.admin.getRepository(Organization).delete({ id: organizationId }),
        ).resolves.toMatchObject({ affected: 1 });

        const orphans = await db.admin.query(
          'SELECT count(*)::int AS count FROM "bank_statements" WHERE "organization_id" = $1',
          [organizationId],
        );
        expect(orphans[0].count).toBe(0);
      }));

    /**
     * ## The case that could not be reconciled at all
     *
     * The statement of a dollar account is in dollars; the ledger keeps the books in pesos. The
     * match compared `signedAmount(transaction)` against `line.debit − line.credit` — the two
     * currencies, directly — so no match on a foreign account ever balanced, the difference was
     * never zero, and `closeStatement` was unreachable. Every one of these assertions fails on the
     * previous implementation.
     */
    describe('a bank account in a currency other than the books', () => {
      let usdAccountId: string;
      let usdGlAccountId: string;

      beforeEach(async () => {
        const usdGl = await db.admin.getRepository(Account).save(
          db.uow.getRepository(Account).create({
            organizationId,
            code: '1105',
            name: { es: 'Banco USD' },
            type: AccountType.ASSET,
            category: AccountCategory.CURRENT_ASSET,
            nature: AccountNature.DEBIT,
            isPostable: true,
            isActive: true,
          }),
        );
        usdGlAccountId = usdGl.id;

        const usdAccount = await db.admin.getRepository(BankAccount).save(
          db.uow.getRepository(BankAccount).create({
            organizationId,
            name: 'Popular USD',
            accountNumber: `USD${Date.now()}`.slice(0, 20),
            accountType: BankAccountType.CHECKING,
            currencyCode: 'USD',
            glAccountId: usdGlAccountId,
          }),
        );
        usdAccountId = usdAccount.id;
      });

      /** USD 1,000 into the dollar account, booked at 60 — 60,000 pesos in the books. */
      const postUsdReceipt = async () =>
        db.uow.transaction((manager) =>
          entries.createWithManager(
            manager,
            {
              date: '2026-03-05',
              description: 'Cobro en dólares',
              journalId,
              lines: [
                {
                  accountId: usdGlAccountId,
                  debit: 60_000,
                  credit: 0,
                  description: 'Cobro en dólares',
                  currencyCode: 'USD',
                  foreignCurrencyDebit: 1_000,
                  foreignCurrencyCredit: 0,
                  exchangeRate: 60,
                },
                {
                  accountId: account['receivable'],
                  debit: 0,
                  credit: 60_000,
                  description: 'Cobro en dólares',
                },
              ],
            } as never,
            organizationId,
          ),
        );

      const importUsdCsv = async (body: string, overrides: Record<string, unknown> = {}) =>
        reconciliation.importStatement(
          await inspectedFile('statementImport', 'estado-usd.csv', body),
          {
            bankAccountId: usdAccountId,
            startDate: '2026-03-01',
            endDate: '2026-03-31',
            startingBalance: 0,
            endingBalance: 1_000,
            dateColumn: 'Fecha',
            descriptionColumn: 'Concepto',
            debitColumn: 'Entrada',
            creditColumn: 'Salida',
            dateFormat: 'dd/MM/yyyy',
            decimalSeparator: '.',
            ...overrides,
          } as never,
          organizationId,
          ACTOR,
        );

      const USD_CSV = ['Fecha,Concepto,Entrada,Salida', '05/03/2026,Cobro en dolares,1000.00,'].join(
        '\n',
      );

      it('stamps the account currency on the statement', () =>
        db.asTenant(organizationId, async () => {
          const statement = await importUsdCsv(USD_CSV);
          expect(statement.currencyCode).toBe('USD');
        }));

      it('states the proof in the account currency, not the books', () =>
        db.asTenant(organizationId, async () => {
          await postUsdReceipt();
          const statement = await importUsdCsv(USD_CSV);
          const summary = await reconciliation.summary(statement.id, organizationId);

          expect(summary.currencyCode).toBe('USD');
          expect(summary.baseCurrency).toBe('DOP');
          // Dollars, not the 60,000 pesos the ledger carries.
          expect(summary.bookBalance).toBe(1_000);
        }));

      it('matches a dollar statement line against a dollar ledger line', () =>
        db.asTenant(organizationId, async () => {
          await postUsdReceipt();
          const statement = await importUsdCsv(USD_CSV);
          const suggestions = await reconciliation.suggestMatches(statement.id, organizationId);

          expect(suggestions[0].candidates.length).toBeGreaterThan(0);
          // The candidate is offered at its dollar amount.
          expect(suggestions[0].candidates[0].amount).toBe(1_000);

          await reconciliation.confirmMatch(
            {
              statementId: statement.id,
              bankTransactionIds: [statement.transactions[0].id],
              journalEntryLineIds: [suggestions[0].candidates[0].journalEntryLineId],
            } as never,
            organizationId,
            ACTOR,
          );

          const summary = await reconciliation.summary(statement.id, organizationId);
          expect(summary.difference).toBe(0);
          expect(summary.isReconciled).toBe(true);
        }));

      it('closes the statement once the dollar account agrees', () =>
        db.asTenant(organizationId, async () => {
          await postUsdReceipt();
          const statement = await importUsdCsv(USD_CSV);
          const suggestions = await reconciliation.suggestMatches(statement.id, organizationId);
          await reconciliation.confirmMatch(
            {
              statementId: statement.id,
              bankTransactionIds: [statement.transactions[0].id],
              journalEntryLineIds: [suggestions[0].candidates[0].journalEntryLineId],
            } as never,
            organizationId,
            ACTOR,
          );

          const closed = await reconciliation.closeStatement(statement.id, organizationId, ACTOR);
          expect(closed.status).toBe(StatementStatus.RECONCILED);
        }));

      /**
       * A posting that never recorded its document-currency amount cannot be matched, and the
       * proof says so instead of dropping it. Guessing it from today's rate would give a different
       * answer every day.
       */
      it('surfaces a ledger line with no document amount rather than discarding it', () =>
        db.asTenant(organizationId, async () => {
          await db.uow.transaction((manager) =>
            entries.createWithManager(
              manager,
              {
                date: '2026-03-06',
                description: 'Movimiento sin importe en divisa',
                journalId,
                lines: [
                  { accountId: usdGlAccountId, debit: 6_000, credit: 0 },
                  { accountId: account['receivable'], debit: 0, credit: 6_000 },
                ],
              } as never,
              organizationId,
            ),
          );

          const statement = await importUsdCsv(USD_CSV);
          const summary = await reconciliation.summary(statement.id, organizationId);
          expect(summary.unreadableLedgerCount).toBe(1);
          expect(summary.outstandingLedgerAmount).toBe(0);
        }));
    });

    it('counts an excluded line out of the proof, with its reason recorded', () =>
      db.asTenant(organizationId, async () => {
        const statement = await importCsv(
          [
            'Fecha,Concepto,Entrada,Salida',
            '05/03/2026,Cargo duplicado del banco,,500.00',
          ].join('\n'),
          { endingBalance: 0 },
        );

        await reconciliation.excludeTransaction(
          statement.transactions[0].id,
          { reason: 'Cargo duplicado que el banco revirtió en abril' } as never,
          organizationId,
        );

        const summary = await reconciliation.summary(statement.id, organizationId);
        expect(summary.unrecordedStatementCount).toBe(0);
        expect(summary.statementIsInternallyConsistent).toBe(true);
        expect(summary.difference).toBe(0);
      }));
  });

  describe('confirming on its own, and learning from what people undo', () => {
    it('labels what it matched alone, and pauses the account when people undo it all', () =>
      db.asTenant(organizationId, async () => {
        const lines = ['Fecha,Concepto,Entrada,Salida'];
        for (let i = 1; i <= 20; i++) {
          const amount = 1000 + i;
          await postToBank(`2026-03-${String(i).padStart(2, '0')}`, amount, `Cobro ${i}`);
          lines.push(`${String(i).padStart(2, '0')}/03/2026,Deposito ${i},${amount}.00,`);
        }
        const statement = await importCsv(lines.join('\n'), { endingBalance: 20 * 1000 + 210 });

        const outcomes = await db.admin.query(`SELECT score, undone_at FROM reconciliation_auto_outcomes WHERE statement_id = $1`, [statement.id]);
        expect(outcomes).toHaveLength(20);
        const labelled = await db.admin.query(
          `SELECT count(*)::int AS n FROM ai_record_provenance WHERE organization_id = $1 AND source = 'AI_RECONCILIATION'`,
          [organizationId],
        );
        expect(labelled[0].n).toBe(20);
        expect((await reconciliation.effectiveSettings(organizationId, bankAccountId)).paused).toBe(false);

        // A person undoes everything it did: every one counts against it, and the account stops.
        expect(await reconciliation.undoAutomatic(statement.id, organizationId, ACTOR)).toEqual({ undone: 20 });
        const effective = await reconciliation.effectiveSettings(organizationId, bankAccountId);
        expect(effective).toMatchObject({ paused: true, pausedReason: 'undo_rate', samples: 20, precision: 0 });
        expect(await reconciliation.applyRules(statement.id, organizationId, ACTOR)).toEqual({ matched: 0, created: 0 });

        // A person resumes it.
        await reconciliation.updateAccountSettings(organizationId, bankAccountId, { resume: true }, ACTOR);
        expect((await reconciliation.effectiveSettings(organizationId, bankAccountId)).paused).toBe(false);
      }));

    it('suggests the account an unexplained bank line belongs to, from how the company booked its like', () =>
      db.asTenant(organizationId, async () => {
        const rule = await reconciliation.createRule(
          {
            name: 'Comisiones',
            conditionField: RuleConditionField.DESCRIPTION,
            conditionOperator: RuleConditionOperator.CONTAINS,
            conditionValue: 'comision',
            direction: RuleDirection.MONEY_OUT,
            action: RuleAction.CREATE_ENTRY,
            targetAccountId: account['fees'],
          } as never,
          organizationId,
        );
        await importCsv(
          ['Fecha,Concepto,Entrada,Salida', '02/03/2026,Comision manejo ahorros,,150.00', '05/03/2026,Comision manejo ahorros,,151.00', '09/03/2026,Comision manejo ahorros,,152.00'].join('\n'),
          { endDate: '2026-03-15', endingBalance: -453 },
        );
        await reconciliation.deleteRule(rule.id, organizationId);

        const statement = await importCsv(['Fecha,Concepto,Entrada,Salida', '20/03/2026,Cargo manejo ahorros marzo,,155.00'].join('\n'), {
          startDate: '2026-03-16',
          endingBalance: -155,
        });
        const [suggestion] = await reconciliation.categorySuggestions(statement.id, organizationId);
        expect(suggestion).toMatchObject({ accountId: account['fees'], support: 3 });
        expect(suggestion.probability).toBeGreaterThan(0.6);

        await reconciliation.applyCategory(statement.id, suggestion.bankTransactionId, account['fees'], organizationId, ACTOR, {
          probability: suggestion.probability,
          suggestedAccountId: suggestion.accountId,
        });
        const [line] = await db.uow.getRepository(BankTransaction).find({ where: { statementId: statement.id } });
        expect(line.status).toBe(TransactionStatus.MATCHED);
        const [record] = await db.admin.query(`SELECT fields FROM ai_record_provenance WHERE organization_id = $1 AND source = 'AI_RECONCILIATION'`, [organizationId]);
        expect(record.fields).toEqual({ accepted: ['accountId'], edited: [] });
        // Booked once: asking again for the same line is refused, not posted twice.
        await expect(
          reconciliation.applyCategory(statement.id, suggestion.bankTransactionId, account['fees'], organizationId, ACTOR, null),
        ).rejects.toMatchObject({ messageKey: 'reconciliation.transaction_not_unmatched' });
      }));
  });
});
