import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Organization } from '../organizations/entities/organization.entity';
import { OrganizationSettings } from '../organizations/entities/organization-settings.entity';
import { Ledger } from '../accounting/entities/ledger.entity';
import { Journal } from '../journal-entries/entities/journal.entity';
import { CreateJournalEntryDto } from '../journal-entries/dto/create-journal-entry.dto';
import { Account } from '../chart-of-accounts/entities/account.entity';
import { Customer } from './entities/customer.entity';
import { ExchangeRate } from '../currencies/entities/exchange-rate.entity';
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
import { JournalEntriesService } from '../journal-entries/journal-entries.service';
import { JournalEntryNumberingService } from '../journal-entries/journal-entry-numbering.service';
import { AuditTrailService } from '../audit/audit.service';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { AccountBalancesService } from '../chart-of-accounts/account-balances.service';
import { testExchangeRateResolver } from '../currencies/exchange-rate-resolver.testing';
import { CustomerPaymentsService } from './customer-payments.service';
import { CustomerStatementService } from './customer-statement.service';
import { randomUUID } from 'crypto';
import { CustomerPaymentStatus, InvoiceStatus, InvoiceType, UnreceivedCause } from '@virtex/shared/types';
import { CustomerPayment } from './entities/customer-payment.entity';
import { CancellationMode, Invoice } from '../invoices/entities/invoice.entity';
import { restateInvoiceBalance } from '../invoices/contracts/invoice-balance.contract';
import { InvoiceRejectionService } from '../invoices/services/invoice-rejection.service';
import {
  BankAccount,
  BankAccountType,
} from '../treasury/entities/bank-account.entity';
import { LedgerNarrativeService } from '../journal-entries/ledger-narrative.service';
import { I18nService } from '../i18n/i18n.service';

/**
 * Collections from customers.
 *
 * The three things this module could not previously do at all: withhold, hold an advance, and
 * reverse a bounced cheque.
 */
const DB_AVAILABLE = Boolean(process.env['DB_HOST'] && process.env['DB_NAME']);
const describeWithDb = DB_AVAILABLE ? describe : describe.skip;

/**
 * The foreign currency this suite publishes rates for.
 *
 * Rates are not tenant-scoped — what a currency was worth on a day is a fact about the market —
 * so the `exchange_rate` table is shared by every suite Jest runs in parallel. Each suite that
 * publishes rates therefore owns a pair of its own: payables EUR→DOP, receipts GBP→DOP, treasury
 * USD→DOP. Two suites writing the same pair for the same day either collide on
 * `UQ_exchange_rate_pair_date_type` or, worse, overwrite one another's rate and change the other's
 * expected figures — which is exactly what made these three fail intermittently.
 */
const FOREIGN = 'GBP';

describeWithDb('customer collections', () => {
  jest.setTimeout(120_000);

  let dataSource: DataSource;
  let receipts: CustomerPaymentsService;
  let balances: AccountBalancesService;
  /** Posts the receivable the ageing is then tied to. */
  let entries: JournalEntriesService;
  let salesJournalId: string;

  let organizationId: string;
  let ledgerId: string;
  let customerId: string;
  const account: Record<string, string> = {};
  let bankAccountId: string;

  const ACTOR = '33333333-3333-4333-8333-333333333333';

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'],
      port: Number(process.env['DB_PORT'] ?? 5432),
      username: process.env['DB_USERNAME'],
      password: process.env['DB_PASSWORD'] || undefined,
      database: process.env['DB_NAME'],
      synchronize: false,
      logging: false,
      entities: [`${__dirname}/../**/*.entity.{js,ts}`],
    });
    await dataSource.initialize();

    const audit = new AuditTrailService(dataSource.getRepository(AuditLog));
    balances = new AccountBalancesService(dataSource);
    const numbering = new JournalEntryNumberingService();
    entries = new JournalEntriesService(
      dataSource.getRepository(JournalEntry),
      dataSource.getRepository(JournalEntryAttachment),
      dataSource,
      {} as never,
      {} as never,
      { startApprovalProcess: jest.fn().mockResolvedValue(null), announcePending: jest.fn() } as never,
      new EventEmitter2(),
      { enforceLimit: jest.fn().mockResolvedValue(undefined) } as never,
      numbering,
      audit,
      testExchangeRateResolver(dataSource),
    );

    receipts = new CustomerPaymentsService(
      dataSource.getRepository(CustomerPayment),
      entries,
      numbering,
      testExchangeRateResolver(dataSource),
      dataSource,
      balances,
      // The real narrative service, so the entries carry the sentences the ledger will actually
      // show rather than a stub's.
      new LedgerNarrativeService(new I18nService()),
      new EventEmitter2(),
    );
  });

  afterAll(async () => {
    await dataSource?.destroy();
  });

  beforeEach(async () => {
    const org = await dataSource.getRepository(Organization).save(
      dataSource.getRepository(Organization).create({
        legalName: `AR ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timezone: 'America/Santo_Domingo',
      }),
    );
    organizationId = org.id;

    const ledger = await dataSource.getRepository(Ledger).save(
      dataSource.getRepository(Ledger).create({
        organizationId,
        name: 'Principal',
        currency: 'DOP',
        isDefault: true,
        isActive: true,
      }),
    );
    ledgerId = ledger.id;

    const journals = await dataSource.getRepository(Journal).save([
      { organizationId, code: 'COBROS', name: 'Cobros', type: 'BANK' as const },
      { organizationId, code: 'VENTAS', name: 'Ventas', type: 'SALES' as const },
    ]);
    salesJournalId = journals.find((journal) => journal.code === 'VENTAS')!.id;

    const make = async (
      key: string,
      code: string,
      type: AccountType,
      category: AccountCategory,
      nature: AccountNature,
      systemRole: AccountRole | null = null,
    ) => {
      const saved = await dataSource.getRepository(Account).save(
        dataSource.getRepository(Account).create({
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
    await make('receivable', '1201', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT, AccountRole.ACCOUNTS_RECEIVABLE);
    await make('withholdingReceivable', '1170', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT, AccountRole.WITHHOLDING_RECEIVABLE);
    await make('discount', '4901', AccountType.REVENUE, AccountCategory.OPERATING_REVENUE, AccountNature.DEBIT, AccountRole.SALES_DISCOUNTS);
    await make('forex', '5901', AccountType.EXPENSE, AccountCategory.NON_OPERATING_EXPENSE, AccountNature.DEBIT, AccountRole.FOREX_GAIN_LOSS);
    await make('revenue', '4101', AccountType.REVENUE, AccountCategory.OPERATING_REVENUE, AccountNature.CREDIT, AccountRole.SALES_REVENUE);
    // A liability, never a negative receivable: money held against no document is owed back.
    await make('advances', '2170', AccountType.LIABILITY, AccountCategory.CURRENT_LIABILITY, AccountNature.CREDIT, AccountRole.CUSTOMER_ADVANCES);

    await dataSource.getRepository(OrganizationSettings).save(
      dataSource.getRepository(OrganizationSettings).create({
        organizationId,
        baseCurrency: 'DOP',
        defaultAccountsReceivableId: account['receivable'],
        defaultCustomerAdvancesAccountId: account['advances'],
        defaultForexGainLossAccountId: account['forex'],
      }),
    );

    await dataSource.getRepository(AccountingPeriod).save([
      { organizationId, name: 'Mayo 2026', startDate: '2026-05-01' as unknown as Date, endDate: '2026-05-31' as unknown as Date, status: PeriodStatus.OPEN },
      { organizationId, name: 'Junio 2026', startDate: '2026-06-01' as unknown as Date, endDate: '2026-06-30' as unknown as Date, status: PeriodStatus.OPEN },
    ]);

    const customer = await dataSource.getRepository(Customer).save(
      dataSource.getRepository(Customer).create({
        organizationId,
        companyName: 'Distribuidora Nacional',
        email: `cliente-${Math.random().toString(36).slice(2, 8)}@ejemplo.do`,
      }),
    );
    customerId = customer.id;

    // Payments leave (or land in) a real bank account now, not a control account: two
    // accounts sharing one control account produced indistinguishable payments, and a bank
    // statement could never be matched back to either.
    const bankAccount = await dataSource.getRepository(BankAccount).save(
      dataSource.getRepository(BankAccount).create({
        organizationId,
        name: 'Cuenta de cobros',
        accountNumber: `AR-${Date.now()}`,
        accountType: BankAccountType.CHECKING,
        currencyCode: 'DOP',
        glAccountId: account['bank'],
      }),
    );
    bankAccountId = bankAccount.id;
  });

  afterEach(async () => {
    await dataSource
      .getRepository(Organization)
      .delete({ id: organizationId });
    // Scoped to the pair this suite publishes, and that pair is this suite's alone: Jest runs
    // suites in parallel workers against one database and rates are not tenant-scoped, so a
    // second suite writing GBP→DOP for the same day would collide on
    // `UQ_exchange_rate_pair_date_type` or silently overwrite the rate this suite's arithmetic
    // depends on. Payables uses EUR, receipts GBP, treasury USD. `DELETE FROM "exchange_rate"`
    // with no predicate deletes every other suite's rates as well, which is what used to make the
    // consolidation and exchange-rate suites fail with "no rate found" for pairs they had just
    // inserted.
    await dataSource.query(
      'DELETE FROM "exchange_rate" WHERE "fromCurrency" = $1 AND "toCurrency" = $2',
      [FOREIGN, 'DOP'],
    );
  });

  /**
   * An issued invoice, written directly.
   *
   * The invoicing module has its own suite; what matters here is an open receivable with a known
   * balance, currency and rate.
   */
  const openInvoice = async (
    amount: number,
    options: { currencyCode?: string; exchangeRate?: number; dueDate?: string } & Partial<Invoice> = {},
  ): Promise<Invoice> =>
    dataSource.getRepository(Invoice).save(
      dataSource.getRepository(Invoice).create({
        organizationId,
        customerId,
        customerName: 'Distribuidora Nacional',
        invoiceNumber: `F-${Math.random().toString(36).slice(2, 8)}`,
        issueDate: '2026-05-01',
        dueDate: options.dueDate ?? '2026-05-31',
        status: InvoiceStatus.PENDING,
        currencyCode: options.currencyCode ?? 'DOP',
        exchangeRate: options.exchangeRate ?? 1,
        subtotal: amount,
        tax: 0,
        total: amount,
        netReceivable: amount,
        balance: amount,
        totalInBaseCurrency: amount * (options.exchangeRate ?? 1),
        ...options,
      } as never) as unknown as Invoice,
    );

  const signedBalance = async (key: string, asOf = '2026-06-30') =>
    (await balances.balancesAsOf({ organizationId, ledgerId, asOf })).get(account[key]) ?? 0;

  it('applies a collection and relieves the receivable', async () => {
    const invoice = await openInvoice(10_000);

    const receipt = await receipts.create(
      {
        customerId,
        paymentDate: '2026-05-15',
        bankAccountId,
        amountReceived: 10_000,
        lines: [{ invoiceId: invoice.id, amount: 10_000 }],
      },
      organizationId,
      ACTOR,
    );

    expect(receipt.receiptNumber).toMatch(/^REC-2026-\d{6}$/);
    expect(await signedBalance('bank')).toBe(10_000);
    expect(await signedBalance('receivable')).toBe(-10_000);

    const after = await dataSource.getRepository(Invoice).findOneByOrFail({ id: invoice.id });
    expect(after.status).toBe(InvoiceStatus.PAID);
    expect(after.balance).toBe(0);
  });

  describe('how it was paid', () => {
    const paidBy = (stated: Partial<Parameters<CustomerPaymentsService['create']>[0]>) =>
      receipts.create({ customerId, paymentDate: '2026-05-15', bankAccountId, amountReceived: 500, ...stated }, organizationId, ACTOR);
    const method = (code: string, kind: string, active = true) =>
      dataSource.query(`INSERT INTO "payment_methods" ("organization_id", "code", "name", "kind", "is_active") VALUES ($1, $2, $2, $3, $4)`, [organizationId, code, kind, active]);

    it('is recorded in the words every other document uses', async () => {
      expect(await paidBy({ paymentMethod: 'CHECK' })).toMatchObject({ paymentMethod: 'CHECK', paymentMethodCode: null });
      // It lands in a bank account: that is what one that says nothing was.
      expect(await paidBy({})).toMatchObject({ paymentMethod: 'BANK_TRANSFER', paymentMethodCode: null });
    });

    it('is what the company’s own method says, whatever the request adds', async () => {
      await method('ZELLE', 'BANK_TRANSFER');
      expect(await paidBy({ paymentMethodCode: ' zelle ', paymentMethod: 'CASH' })).toMatchObject({ paymentMethod: 'BANK_TRANSFER', paymentMethodCode: 'ZELLE' });
    });

    it('is refused when the method is unknown, retired or brings no money in', async () => {
      await method('OLD', 'CASH', false);
      await method('ON_ACCOUNT', 'CREDIT');
      await expect(paidBy({ paymentMethodCode: 'NOPE' })).rejects.toMatchObject({ messageKey: 'treasury.payment_method_unknown' });
      await expect(paidBy({ paymentMethodCode: 'OLD' })).rejects.toMatchObject({ messageKey: 'treasury.payment_method_unknown' });
      await expect(paidBy({ paymentMethodCode: 'ON_ACCOUNT' })).rejects.toMatchObject({ messageKey: 'customers.receipt_method_brings_no_money' });
    });

    it('is translated when the version before this one records it', async () => {
      const { id } = await paidBy({});
      const written = async (word: string) =>
        (await dataSource.query(`UPDATE "customer_payments" SET "payment_method" = $2 WHERE "id" = $1 RETURNING "payment_method"`, [id, word]))[0][0].payment_method;
      expect(await written('CHEQUE')).toBe('CHECK');
      expect(await written('CARD')).toBe('CREDIT_CARD');
      await expect(written('CREDIT')).rejects.toThrow(/CHK_customer_payments_payment_method/);
    });
  });

  it('settles the withheld portion without cash arriving', async () => {
    const invoice = await openInvoice(10_000);

    // The customer keeps 1,000 of ISR and pays it to the authority on our behalf.
    await receipts.create(
      {
        customerId,
        paymentDate: '2026-05-20',
        bankAccountId,
        amountReceived: 9_000,
        lines: [
          { invoiceId: invoice.id, amount: 9_000, incomeTaxWithheld: 1_000 },
        ],
      },
      organizationId,
      ACTOR,
    );

    const after = await dataSource.getRepository(Invoice).findOneByOrFail({ id: invoice.id });
    // The invoice is fully settled even though only 9,000 arrived. Without a withholding field the
    // receivable stayed 1,000 short forever.
    expect(after.status).toBe(InvoiceStatus.PAID);
    expect(after.balance).toBe(0);

    expect(await signedBalance('bank')).toBe(9_000);
    expect(await signedBalance('withholdingReceivable')).toBe(1_000);
    expect(await signedBalance('receivable')).toBe(-10_000);
  });

  it('holds an overpayment as unapplied cash instead of refusing it', async () => {
    const invoice = await openInvoice(5_000);

    const receipt = await receipts.create(
      {
        customerId,
        paymentDate: '2026-05-20',
        bankAccountId,
        amountReceived: 8_000,
        lines: [{ invoiceId: invoice.id, amount: 5_000 }],
      },
      organizationId,
      ACTOR,
    );

    expect(receipt.unappliedAmount).toBe(3_000);
    expect(await signedBalance('bank')).toBe(8_000);
    // Only what an invoice actually owed is relieved. The 3,000 held against no document is a
    // liability of its own: crediting it here drove the receivable control account below zero and
    // broke the ageing report's reconciliation by exactly that amount.
    expect(await signedBalance('receivable')).toBe(-5_000);
    expect(await signedBalance('advances')).toBe(-3_000);
  });

  it('records a pure advance with no invoice at all', async () => {
    const receipt = await receipts.create(
      {
        customerId,
        paymentDate: '2026-05-10',
        bankAccountId,
        amountReceived: 4_000,
        lines: [],
      },
      organizationId,
      ACTOR,
    );

    expect(receipt.unappliedAmount).toBe(4_000);
    expect(await signedBalance('bank')).toBe(4_000);
    expect(await signedBalance('advances')).toBe(-4_000);
    // Nothing was invoiced, so nothing is collectible: the receivable must not have moved at all.
    expect(await signedBalance('receivable')).toBe(0);
  });

  it('settles a later invoice from the advance, without asking the customer to pay twice', async () => {
    const held = await receipts.create(
      { customerId, paymentDate: '2026-05-10', bankAccountId, amountReceived: 4_000, lines: [] },
      organizationId,
      ACTOR,
    );
    expect(held.unappliedAmount).toBe(4_000);

    const invoice = await openInvoice(3_000);
    const applied = await receipts.create(
      {
        customerId,
        paymentDate: '2026-05-20',
        bankAccountId,
        amountReceived: 0,
        advanceApplied: 3_000,
        lines: [{ invoiceId: invoice.id, amount: 3_000 }],
      },
      organizationId,
      ACTOR,
    );

    expect(applied.advanceAppliedAmount).toBe(3_000);
    expect(applied.unappliedAmount).toBe(0);
    // No cash arrived: the money was already in the bank from the first receipt.
    expect(await signedBalance('bank')).toBe(4_000);
    // The liability is discharged by what was spent, and the receivable relieved by the same.
    // (`openInvoice` writes the document only, so the control account carries just this credit.)
    expect(await signedBalance('advances')).toBe(-1_000);
    expect(await signedBalance('receivable')).toBe(-3_000);
    expect((await dataSource.getRepository(Invoice).findOneByOrFail({ id: invoice.id })).balance).toBe(0);
  });

  it('refuses to draw more advance than the customer holds', async () => {
    await receipts.create(
      { customerId, paymentDate: '2026-05-10', bankAccountId, amountReceived: 1_000, lines: [] },
      organizationId,
      ACTOR,
    );
    const invoice = await openInvoice(3_000);

    await expect(
      receipts.create(
        {
          customerId,
          paymentDate: '2026-05-20',
          bankAccountId,
          amountReceived: 0,
          advanceApplied: 3_000,
          lines: [{ invoiceId: invoice.id, amount: 3_000 }],
        },
        organizationId,
        ACTOR,
      ),
    ).rejects.toThrow();
  });

  it('refuses to void a receipt whose advance a later receipt already spent', async () => {
    const held = await receipts.create(
      { customerId, paymentDate: '2026-05-10', bankAccountId, amountReceived: 4_000, lines: [] },
      organizationId,
      ACTOR,
    );
    const invoice = await openInvoice(3_000);
    await receipts.create(
      {
        customerId,
        paymentDate: '2026-05-20',
        bankAccountId,
        amountReceived: 0,
        advanceApplied: 3_000,
        lines: [{ invoiceId: invoice.id, amount: 3_000 }],
      },
      organizationId,
      ACTOR,
    );

    // Reversing it anyway would leave the customer holding a negative balance on account.
    await expect(
      receipts.voidPayment(held.id, { reason: 'Cheque devuelto' }, organizationId, ACTOR),
    ).rejects.toThrow();
  });

  it('books the realised exchange difference on a foreign-currency invoice', async () => {
    await dataSource.getRepository(ExchangeRate).save({
      fromCurrency: FOREIGN,
      toCurrency: 'DOP',
      rate: 60,
      date: new Date('2026-05-15T00:00:00.000Z'),
    });

    // Booked at 58, collected at 60: the peso weakened, so we receive more than the receivable
    // was carried at. A gain.
    const invoice = await openInvoice(1_000, { currencyCode: FOREIGN, exchangeRate: 58 });

    await receipts.create(
      {
        customerId,
        paymentDate: '2026-05-20',
        bankAccountId,
        amountReceived: 1_000,
        currencyCode: FOREIGN,
        lines: [{ invoiceId: invoice.id, amount: 1_000 }],
      },
      organizationId,
      ACTOR,
    );

    expect(await signedBalance('bank')).toBe(60_000);
    expect(await signedBalance('receivable')).toBe(-58_000);
    // A credit to the exchange account: a gain, so negative under `debit − credit`.
    expect(await signedBalance('forex')).toBe(-2_000);
  });

  it('refuses a receipt in one currency against an invoice in another (TES-01)', async () => {
    await dataSource.getRepository(ExchangeRate).save({
      fromCurrency: FOREIGN,
      toCurrency: 'DOP',
      rate: 60,
      date: new Date('2026-05-15T00:00:00.000Z'),
    });
    // A dollar receipt applied to a peso invoice used to relieve it one-for-one and book the gap
    // as an exchange "gain". Nothing may be posted.
    const before = await signedBalance('bank');
    const pesos = await openInvoice(200);
    await expect(
      receipts.create(
        {
          customerId,
          paymentDate: '2026-05-21',
          bankAccountId,
          amountReceived: 200,
          currencyCode: FOREIGN,
          lines: [{ invoiceId: pesos.id, amount: 200 }],
        },
        organizationId,
        ACTOR,
      ),
    ).rejects.toMatchObject({ messageKey: 'customers.receipt_currency_differs_from_invoice' });
    expect(await signedBalance('bank')).toBe(before);
  });

  it('records the foreign amount on the bank and receivable lines (TES-02)', async () => {
    await dataSource.getRepository(ExchangeRate).save({
      fromCurrency: FOREIGN,
      toCurrency: 'DOP',
      rate: 60,
      date: new Date('2026-05-15T00:00:00.000Z'),
    });
    const invoice = await openInvoice(300, { currencyCode: FOREIGN, exchangeRate: 58 });
    const receipt = await receipts.create(
      {
        customerId,
        paymentDate: '2026-05-20',
        bankAccountId,
        amountReceived: 300,
        currencyCode: FOREIGN,
        lines: [{ invoiceId: invoice.id, amount: 300 }],
      },
      organizationId,
      ACTOR,
    );
    const lines: Array<{ currency_code: string | null; fd: string; fc: string; debit: string; credit: string }> = await dataSource.query(
      `SELECT l.currency_code, l.foreign_currency_debit AS fd, l.foreign_currency_credit AS fc, l.debit, l.credit
         FROM journal_entry_lines l
         JOIN customer_payments p ON p.journal_entry_id = l.journal_entry_id
        WHERE p.id = $1 AND l.currency_code IS NOT NULL
        ORDER BY l.debit DESC`,
      [receipt.id],
    );
    expect(lines.map((l) => [l.currency_code, Number(l.fd), Number(l.fc)])).toEqual([
      [FOREIGN, 300, 0], // the bank received 300 in the foreign currency
      [FOREIGN, 0, 300], // and 300 of foreign receivable was relieved
    ]);
  });

  it('reverses a bounced cheque and puts the balance back', async () => {
    const invoice = await openInvoice(10_000);
    const receipt = await receipts.create(
      {
        customerId,
        paymentDate: '2026-05-15',
        bankAccountId,
        amountReceived: 10_000,
        lines: [{ invoiceId: invoice.id, amount: 10_000 }],
      },
      organizationId,
      ACTOR,
    );

    const voided = await receipts.voidPayment(
      receipt.id,
      { reason: 'Cheque devuelto por fondos insuficientes', reversalDate: '2026-05-25' },
      organizationId,
      ACTOR,
    );

    expect(voided.status).toBe(CustomerPaymentStatus.VOID);
    expect(voided.reversalJournalEntryId).toBeTruthy();

    const after = await dataSource.getRepository(Invoice).findOneByOrFail({ id: invoice.id });
    expect(after.status).toBe(InvoiceStatus.PENDING);
    expect(after.balance).toBe(10_000);

    // The ledger is back where it started, through a reversing entry rather than a deletion.
    expect(await signedBalance('bank')).toBe(0);
    expect(await signedBalance('receivable')).toBe(0);
  });

  /**
   * What an invoice still owes is one sum: what it asked for, less what was collected and less what
   * its notes credited. Three services kept it by adding and subtracting (audit 2026-12-27, FU-54).
   */
  describe('what an invoice owes after one of its documents is undone', () => {
    const credit = async (original: Invoice, amount: number): Promise<Invoice> =>
      dataSource.getRepository(Invoice).save(
        dataSource.getRepository(Invoice).create({
          ...original,
          id: undefined,
          invoiceNumber: `NC-${Math.random().toString(36).slice(2, 8)}`,
          type: InvoiceType.CREDIT_NOTE,
          status: InvoiceStatus.CREDIT_NOTE,
          originalInvoiceId: original.id,
          subtotal: amount,
          total: amount,
          netReceivable: amount,
          balance: 0,
          totalInBaseCurrency: amount,
        } as never) as unknown as Invoice,
      );
    const collect = (invoice: Invoice, amount: number, incomeTaxWithheld = 0) =>
      receipts.create(
        { customerId, paymentDate: '2026-05-15', bankAccountId, amountReceived: amount, lines: [{ invoiceId: invoice.id, amount, incomeTaxWithheld }] },
        organizationId,
        ACTOR,
      );
    const bounce = (receipt: CustomerPayment) =>
      receipts.voidPayment(receipt.id, { reason: 'Cheque devuelto', reversalDate: '2026-05-25' }, organizationId, ACTOR);
    const now = (invoice: Invoice) => dataSource.getRepository(Invoice).findOneByOrFail({ id: invoice.id });

    it('a bounced cheque does not bring back what a note had credited', async () => {
      const invoice = await openInvoice(1_000);
      const receipt = await collect(invoice, 1_000);
      await credit(invoice, 300);

      await bounce(receipt);
      expect(await now(invoice)).toMatchObject({ balance: 700, status: InvoiceStatus.PENDING });
    });

    it('nor an invoice that a note annulled', async () => {
      const invoice = await openInvoice(1_000);
      const receipt = await collect(invoice, 1_000);
      await credit(invoice, 1_000);
      await dataSource.getRepository(Invoice).update(invoice.id, { status: InvoiceStatus.VOID, cancellationMode: CancellationMode.CREDIT_NOTE, balance: 0 });

      await bounce(receipt);
      expect(await now(invoice)).toMatchObject({ balance: 0, status: InvoiceStatus.VOID });
    });

    it('a rejected note gives back its own amount, and what the customer withheld counts once', async () => {
      const invoice = await openInvoice(1_000);
      await collect(invoice, 400, 100);
      const note = await credit(invoice, 200);
      await dataSource.getRepository(Invoice).update(invoice.id, { balance: 300, creditedTotal: 200 });

      const rejections = new InvoiceRejectionService(
        dataSource,
        { holdGoods: jest.fn(), returnGoods: jest.fn() } as never,
        {
          lockUnreceived: async () => ({ submission: {}, cause: UnreceivedCause.REJECTED }),
          archive: async () => ({}),
          mayReuseNumber: () => false,
          annul: async () => ({ released: false }),
        } as never,
        {} as never,
        { postCancellation: async () => ({ revenueEntryId: null, costEntryId: null }) } as never,
        { emit: jest.fn() } as never,
        {} as never,
      );
      await rejections.annul(note.id, { reason: 'Rechazada' } as never, organizationId, ACTOR);
      // 1,000 less the 500 that came off with the receipt: 400 in the bank and 100 withheld.
      expect(await now(invoice)).toMatchObject({ balance: 500, status: InvoiceStatus.PARTIALLY_PAID });
    });
  });

  /**
   * The customer's statement of account (audit H-17): issued invoices, receipts and each
   * receipt's reversal on the day it was booked, with the balance after every line. A draft — no
   * entry — is not on it.
   */
  it('states what the customer owed on each day, a bounced cheque included', async () => {
    const statements = new CustomerStatementService(dataSource);
    const invoice = await openInvoice(10_000);
    await dataSource.getRepository(Invoice).update({ id: invoice.id }, { journalEntryId: randomUUID() } as never);
    await openInvoice(4_000, { status: InvoiceStatus.DRAFT }); // never issued: not on the statement
    const receipt = await receipts.create(
      { customerId, paymentDate: '2026-05-15', bankAccountId, amountReceived: 10_000, lines: [{ invoiceId: invoice.id, amount: 10_000 }] },
      organizationId,
      ACTOR,
    );
    await receipts.voidPayment(receipt.id, { reason: 'Cheque devuelto', reversalDate: '2026-05-25' }, organizationId, ACTOR);

    const may = await statements.statement(organizationId, customerId, { from: '2026-05-01', to: '2026-05-31' }, ACTOR);

    expect(may.movements.map((m) => [m.date, m.kind, m.amount, m.balance])).toEqual([
      ['2026-05-01', 'invoice', 10_000, 10_000],
      ['2026-05-15', 'receipt', -10_000, 0],
      ['2026-05-25', 'receipt_void', 10_000, 10_000],
    ]);
    expect(may.closingBalance).toBe(10_000);
    expect(may.partnerName).toBeTruthy();
    const mid = await statements.statement(organizationId, customerId, { from: '2026-05-16', to: '2026-05-20' }, ACTOR);
    expect(mid.openingBalance).toBe(0);
    expect(mid.movements).toEqual([]);
  });

  it('refuses to apply more than an invoice owes', async () => {
    const invoice = await openInvoice(1_000);
    await expect(
      receipts.create(
        {
          customerId,
          paymentDate: '2026-05-15',
          bankAccountId,
          amountReceived: 5_000,
          lines: [{ invoiceId: invoice.id, amount: 5_000 }],
        },
        organizationId,
        ACTOR,
      ),
    ).rejects.toThrow();
  });

  it('ages receivables by how overdue they are', async () => {
    await openInvoice(1_000, { dueDate: '2026-06-30' });
    await openInvoice(2_000, { dueDate: '2026-05-20' });
    await openInvoice(3_000, { dueDate: '2026-03-01' });

    const aging = await receipts.aging(organizationId, '2026-05-25');
    const row = aging.rows.find((candidate) => candidate.partyId === customerId);

    expect(row?.current).toBe(1_000);
    expect(row?.buckets.find((bucket) => bucket.label === '1-30')?.amount).toBe(2_000);
    expect(row?.buckets.find((bucket) => bucket.label === '61-90')?.amount).toBe(3_000);
    expect(aging.totals.total).toBe(6_000);
  });

  /** Recognise a sale in the ledger: debit the receivable, credit revenue. Below zero, undo one. */
  const recogniseInLedger = async (date: string, signed: number) => {
    const amount = Math.abs(signed);
    const [debited, credited] = signed < 0 ? ['revenue', 'receivable'] : ['receivable', 'revenue'];
    return dataSource.transaction((manager) =>
      entries.createWithManager(
        manager,
        {
          date,
          description: 'Venta a crédito',
          journalId: salesJournalId,
          lines: [
            {
              accountId: account[debited],
              debit: amount,
              credit: 0,
              valuations: [{ ledgerId, debit: amount, credit: 0 }],
            },
            {
              accountId: account[credited],
              debit: 0,
              credit: amount,
              valuations: [{ ledgerId, debit: 0, credit: amount }],
            },
          ],
        } as unknown as CreateJournalEntryDto,
        organizationId,
        { actorUserId: ACTOR, systemReason: 'test' },
      ),
    );
  };

  it('ties its total to the receivables control account in the general ledger', async () => {
    await openInvoice(4_000, { dueDate: '2026-06-30' });
    await recogniseInLedger('2026-05-01', 4_000);

    const aging = await receipts.aging(organizationId, '2026-05-25');

    // A receivable is a debit balance, so unlike payables the ledger's figure already carries the
    // sign the report states; there is nothing to flip.
    expect(await signedBalance('receivable', '2026-05-25')).toBe(4_000);
    expect(aging.controlAccountBalance).toBe(4_000);
    expect(aging.totals.total).toBe(4_000);
    expect(aging.controlAccountDifference).toBe(0);
    expect(aging.currencyCode).toBe('DOP');
    expect(aging.unconvertedDocuments).toBe(0);
  });

  it('states the difference when the subledger and the control account disagree', async () => {
    // The invoice register says 4,000 is collectible; the ledger was only ever told about 3,000.
    // That is the condition the report exists to surface, and it has to be a number on the page,
    // not something an auditor discovers by exporting both and subtracting.
    await openInvoice(4_000, { dueDate: '2026-06-30' });
    await recogniseInLedger('2026-05-01', 3_000);

    const aging = await receipts.aging(organizationId, '2026-05-25');

    expect(aging.totals.total).toBe(4_000);
    expect(aging.controlAccountBalance).toBe(3_000);
    expect(aging.controlAccountDifference).toBe(1_000);
  });

  /**
   * What was owed on a day that has gone, which is what an auditor asks for at a year end.
   *
   * The report used to take the balances of today whatever day it was asked for: an invoice collected
   * since was missing from it, one issued since was in it, and the total never agreed with the ledger
   * of that day (audit 2026-12-28, SD-07).
   */
  describe('on a day that has gone', () => {
    /** One document of the sales module, in the register and in the ledger. */
    const issue = async (
      day: string,
      amount: number,
      { dueDate = '2026-06-30', creditOf }: { dueDate?: string; creditOf?: Invoice } = {},
    ): Promise<Invoice> => {
      const { id: journalEntryId } = await recogniseInLedger(day, creditOf ? -amount : amount);
      const document = await openInvoice(amount, {
        dueDate,
        issueDate: day as never,
        journalEntryId,
        ...(creditOf ? { type: InvoiceType.CREDIT_NOTE, status: InvoiceStatus.CREDIT_NOTE, balance: 0, originalInvoiceId: creditOf.id } : {}),
      });
      if (creditOf) await restate(creditOf);
      return document;
    };
    const restate = async ({ id }: Invoice, changes: Partial<Invoice> = {}) => {
      const invoice = Object.assign(await dataSource.getRepository(Invoice).findOneByOrFail({ id }), changes);
      await restateInvoiceBalance(dataSource.manager, invoice);
      return dataSource.getRepository(Invoice).save(invoice);
    };
    const collect = (paymentDate: string, amountReceived: number, lines: Array<{ invoiceId: string; amount: number }>) =>
      receipts.create({ customerId, paymentDate, bankAccountId, amountReceived, lines }, organizationId, ACTOR);

    const days = Array.from({ length: 31 }, (_, index) => `2026-05-${String(index + 1).padStart(2, '0')}`);
    let invoices: Record<'a' | 'b' | 'c' | 'd', Invoice>;

    beforeEach(async () => {
      const a = await issue('2026-05-02', 1_000, { dueDate: '2026-05-12' });
      const b = await issue('2026-05-05', 2_000);
      const bounced = await collect('2026-05-10', 1_000, [{ invoiceId: a.id, amount: 400 }, { invoiceId: b.id, amount: 600 }]);
      const c = await issue('2026-05-12', 500);
      await issue('2026-05-15', 300, { creditOf: b });
      await receipts.voidPayment(bounced.id, { reason: 'Cheque devuelto', reversalDate: '2026-05-18' }, organizationId, ACTOR);
      const cancellation = await recogniseInLedger('2026-05-20', -500);
      await restate(c, { status: InvoiceStatus.VOID, voidedAt: new Date(), cancellationMode: CancellationMode.VOID, cancellationJournalEntryId: cancellation.id });
      // 200 more than the invoice asks for: held on account, which is a liability and not a receivable.
      await collect('2026-05-22', 1_200, [{ invoiceId: a.id, amount: 1_000 }]);
      await issue('2026-05-25', 1_700, { creditOf: b });
      const d = await issue('2026-05-23', 800);
      await collect('2026-05-24', 800, [{ invoiceId: d.id, amount: 800 }]);
      // Goods given back once they were paid for: the company owes the customer 100.
      await issue('2026-05-26', 100, { creditOf: d });
      invoices = { a, b, c, d };
    });

    it('agrees with the ledger every day of the month', async () => {
      const disagree: string[] = [];
      for (const day of days) {
        const aging = await receipts.aging(organizationId, day);
        if (aging.controlAccountDifference !== 0) disagree.push(`${day}: ${aging.totals.total} vs ${aging.controlAccountBalance}`);
      }
      expect(disagree).toEqual([]);
    });

    it('counts what had been issued by then, less what had been settled by then', async () => {
      const owedOn = async (day: string) => (await receipts.aging(organizationId, day)).totals.total;
      expect(await Promise.all(['2026-05-01', '2026-05-04', '2026-05-10', '2026-05-15', '2026-05-18', '2026-05-20', '2026-05-22', '2026-05-23', '2026-05-31'].map(owedOn))).toEqual([
        0, 1_000, 2_000, 2_200, 3_200, 2_700, 1_700, 2_500, 0,
      ]);
      // Three days late on the 15th, when 600 of it was still to be collected.
      const aging = await receipts.aging(organizationId, '2026-05-15');
      expect(aging.totals.buckets.find((bucket) => bucket.label === '1-30')?.amount).toBe(600);
    });

    it('says today what the invoices themselves say', async () => {
      for (const { id } of Object.values(invoices)) {
        expect((await dataSource.getRepository(Invoice).findOneByOrFail({ id })).balance).toBe(0);
      }
      // Nobody owes anything; and the company owes the customer what came back once it was paid for.
      const { rows, totals, controlAccountBalance } = await receipts.aging(organizationId, '2026-05-31');
      expect(rows).toEqual([expect.objectContaining({ partyId: customerId, total: 0, inFavour: 100 })]);
      expect(totals).toMatchObject({ total: 0, inFavour: 100 });
      expect(controlAccountBalance).toBe(-100);
    });

    it('is on the statement too, an annulled invoice included', async () => {
      const { movements, closingBalance } = await new CustomerStatementService(dataSource).statement(
        organizationId, customerId, { from: '2026-05-01', to: '2026-05-31' }, ACTOR,
      );
      expect(movements.filter((line) => line.documentId === invoices.c.id).map((line) => [line.date, line.kind, line.amount])).toEqual([
        ['2026-05-12', 'invoice', 500],
        ['2026-05-20', 'invoice_void', -500],
      ]);
      // The 200 held on account and the 100 to give back.
      expect(closingBalance).toBe(-300);
    });

    it('undoes on the company’s own day a document whose undoing the ledger does not have', async () => {
      // Ten at night of the 19th in Santo Domingo, already the 20th in Greenwich.
      await restate(invoices.c, { cancellationJournalEntryId: null, voidedAt: new Date('2026-05-20T02:00:00.000Z') });
      const { movements } = await new CustomerStatementService(dataSource).statement(
        organizationId, customerId, { from: '2026-05-01', to: '2026-05-31' }, ACTOR,
      );
      expect(movements.find((line) => line.kind === 'invoice_void')?.date).toBe('2026-05-19');
    });
  });

  it('says when it covers only some branches, since the ledger cannot be tied out per branch', async () => {
    await openInvoice(4_000, { dueDate: '2026-06-30' });
    await recogniseInLedger('2026-05-01', 4_000);
    // By entity name: this module does not import the organizations module's entities.
    const branch = await dataSource
      .getRepository('Branch')
      .save({ organizationId, code: 'STI', name: 'Santiago', isHeadquarters: true, isActive: true });

    const whole = await receipts.aging(organizationId, '2026-05-25');
    const oneBranch = await receipts.aging(organizationId, '2026-05-25', { branchId: branch.id });

    expect(whole.coversWholeCompany).toBe(true);
    expect(whole.controlAccountDifference).toBe(0);
    // The invoice predates branches, so the branch slice is empty — and must not read as a
    // 4,000 discrepancy against the company's ledger.
    expect(oneBranch.coversWholeCompany).toBe(false);
    expect(oneBranch.totals.total).toBe(0);
  });

  it('ages a foreign-currency invoice at the closing rate, not the rate it was booked at', async () => {
    const rates = dataSource.getRepository(ExchangeRate);
    await rates.save({
      fromCurrency: FOREIGN,
      toCurrency: 'DOP',
      rate: 58,
      date: new Date('2026-05-01T00:00:00.000Z'),
    });
    await openInvoice(1_000, { currencyCode: FOREIGN, exchangeRate: 58, dueDate: '2026-06-30' });

    // The peso weakens between the invoice and the reporting date.
    await rates.save({
      fromCurrency: FOREIGN,
      toCurrency: 'DOP',
      rate: 62,
      date: new Date('2026-05-20T00:00:00.000Z'),
    });

    const aging = await receipts.aging(organizationId, '2026-05-25');

    // 1,000 restated at 62, which is what the period-end revaluation restates the control account
    // to. Ageing at the booked rate of 58 drifted from it a little further after every close, and
    // nothing anywhere reported the gap.
    expect(aging.totals.total).toBe(62_000);
    expect(aging.unconvertedDocuments).toBe(0);
  });

  it('counts the invoices it could not restate instead of passing them off as converted', async () => {
    // No rate on file for this pair at all: a weekend, a holiday, a feed that has not published.
    await openInvoice(1_000, { currencyCode: FOREIGN, exchangeRate: 58, dueDate: '2026-06-30' });

    const aging = await receipts.aging(organizationId, '2026-05-25');

    // Held at the rate it was booked at, and said so. Converting it at 1, or dropping it from the
    // report, are both ways of stating a total nobody can substantiate.
    expect(aging.totals.total).toBe(58_000);
    expect(aging.unconvertedDocuments).toBe(1);
  });
});
