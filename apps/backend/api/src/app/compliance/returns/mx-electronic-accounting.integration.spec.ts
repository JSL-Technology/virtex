import { numberSeriesFor } from '../../shared/number-series/number-series.testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ExchangeRateResolver } from '../../currencies/exchange-rate-resolver.service';
import { testExchangeRateResolver } from '../../currencies/exchange-rate-resolver.testing';
import { Organization } from '../../organizations/entities/organization.entity';
import { OrganizationSettings } from '../../organizations/entities/organization-settings.entity';
import { Ledger } from '../../accounting/entities/ledger.entity';
import { Journal } from '../../journal-entries/entities/journal.entity';
import { Account } from '../../chart-of-accounts/entities/account.entity';
import {
  AccountCategory,
  AccountNature,
  AccountRole,
  AccountType,
} from '../../chart-of-accounts/enums/account-enums';
import {
  AccountingPeriod,
  PeriodStatus,
} from '../../accounting/entities/accounting-period.entity';
import { JournalEntry } from '../../journal-entries/entities/journal-entry.entity';
import { JournalEntryAttachment } from '../../journal-entries/entities/journal-entry-attachment.entity';
import { JournalEntriesService } from '../../journal-entries/journal-entries.service';
import { JournalEntryNumberingService } from '../../journal-entries/journal-entry-numbering.service';
import { AuditTrailService } from '../../audit/audit.service';
import { ChangeAuditAdapter } from '../../audit/access-audit.adapter';
import { AuditLog } from '../../audit/entities/audit-log.entity';
import { AccountBalancesService } from '../../chart-of-accounts/account-balances.service';
import { CreateJournalEntryDto } from '../../journal-entries/dto/create-journal-entry.dto';
import { PurchaseFiscalRecordsRegistry } from '../../contracts/fiscal-records/purchase-fiscal-records.registry';
import { PayrollFiscalRecordsRegistry } from '../../contracts/fiscal-records/payroll-fiscal-records.registry';
import { ReturnDatasetFactory } from './return-dataset';
import { ReturnsService } from './returns.service';
import {
  AppRoleHarness,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { assignTestTaxId } from '../../common/database/testing/test-taxpayer';

/**
 * Mexico's electronic accounting: the three files of Anexo 24.
 *
 * The audit's finding was that the hard part was done and the easy part was not — `NumUnIdenPol`,
 * the gap-free consecutive per journal per fiscal year that normally forces a ledger rewrite, was
 * already produced, and nothing serialised any of it. These assert the serialisation against a
 * real ledger, because the figures have to be the ones the balance sheet reads: a filing that
 * disagrees with the statements it came from is the defect worth catching.
 */
describeWithDb('Mexican electronic accounting', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let entries: JournalEntriesService;
  let returns: ReturnsService;

  let organizationId: string;
  let generalJournalId: string;
  const account: Record<string, string> = {};

  const ACTOR = '66666666-6666-4666-8666-666666666666';
  /** The company's RFC, drawn for each test: a fixed one collides with any other company holding it. */
  let RFC: string;

  beforeAll(async () => {
    db = await openAppRoleHarness();

    const balances = new AccountBalancesService(db.uow);
    // The engine any market's return goes through, over this ledger: the Mexican documents are
    // three filings of `markets/mx/returns/` and nothing here knows that.
    const purchases = {
      source: () => ({
        sourceName: 'none',
        fiscalDocuments: async () => [],
        foreignPurchases: async () => [],
      }),
    } as unknown as PurchaseFiscalRecordsRegistry;
    const payrollRecords = {
      source: () => ({ sourceName: 'none', payslips: async () => [], events: async () => [] }),
    } as unknown as PayrollFiscalRecordsRegistry;
    returns = new ReturnsService(
      // By entity name: the class belongs to another module (verify:boundaries).
      db.uow.getRepository('Organization'),
      new ReturnDatasetFactory(db.uow, balances, purchases, payrollRecords),
    );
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
  });

  afterAll(async () => {
    await db?.close();
  });

  beforeEach(async () => {
    const org = await db.admin.getRepository(Organization).save(
      db.uow.getRepository(Organization).create({
        legalName: `SAT ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timezone: 'America/Mexico_City',
        country: 'MX',
      }),
    );
    organizationId = org.id;
    RFC = await assignTestTaxId(db.admin, organizationId, { country: 'MX' });

    await db.admin.getRepository(Ledger).save(
      db.uow.getRepository(Ledger).create({
        organizationId,
        name: 'Principal',
        currency: 'MXN',
        isDefault: true,
        isActive: true,
      }),
    );

    const journal = await db.admin.getRepository(Journal).save({
      organizationId,
      code: 'DIARIO',
      name: 'Diario general',
      type: 'GENERAL' as const,
    });
    generalJournalId = journal.id;

    const make = async (
      key: string,
      code: string,
      name: string,
      type: AccountType,
      category: AccountCategory,
      nature: AccountNature,
      fiscalGroupingCode: string | null,
      systemRole: AccountRole | null = null,
    ) => {
      const saved = await db.admin.getRepository(Account).save(
        db.uow.getRepository(Account).create({
          organizationId,
          code,
          name: { es: name },
          type,
          category,
          nature,
          systemRole,
          fiscalGroupingCode,
          isPostable: true,
          isActive: true,
        }),
      );
      account[key] = saved.id;
    };

    await make('bankParent', '102', 'Bancos', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT, '102');
    await make('bank', '102.01', 'Bancos nacionales', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT, '102.01', AccountRole.BANK);
    await make('payable', '201.01', 'Proveedores nacionales', AccountType.LIABILITY, AccountCategory.CURRENT_LIABILITY, AccountNature.CREDIT, '201.01', AccountRole.ACCOUNTS_PAYABLE);
    await make('revenue', '401.01', 'Ventas y/o servicios gravados', AccountType.REVENUE, AccountCategory.OPERATING_REVENUE, AccountNature.CREDIT, '401.01', AccountRole.SALES_REVENUE);

    await db.admin.getRepository(OrganizationSettings).save(
      db.uow.getRepository(OrganizationSettings).create({ organizationId, baseCurrency: 'MXN' }),
    );

    await db.admin.getRepository(AccountingPeriod).save([
      { organizationId, name: 'Mayo 2026', startDate: '2026-05-01' as unknown as Date, endDate: '2026-05-31' as unknown as Date, status: PeriodStatus.OPEN },
      { organizationId, name: 'Junio 2026', startDate: '2026-06-01' as unknown as Date, endDate: '2026-06-30' as unknown as Date, status: PeriodStatus.OPEN },
    ]);
  });

  afterEach(async () => {
    await db.admin.getRepository(Organization).delete({ id: organizationId });
  });

  const post = (
    date: string,
    description: string,
    lines: { accountId: string; debit?: number; credit?: number; description?: string }[],
  ) =>
    entries.create(
      {
        date,
        description,
        journalId: generalJournalId,
        lines: lines.map((line) => ({
          accountId: line.accountId,
          debit: line.debit ?? 0,
          credit: line.credit ?? 0,
          description: line.description,
        })),
      } as CreateJournalEntryDto,
      organizationId,
      { actorUserId: ACTOR },
    );

  /** The month under test. `organizationId` is spread in at each call: it changes per test. */
  const period = { year: 2026, month: 6 };

  describe('Catálogo de cuentas', () => {
    it('maps every account onto its SAT grouping code, with its level and nature', () =>
      db.asTenant(organizationId, async () => {
        const xml = (await returns.generate(organizationId, 'catalogo', period)).body;

        expect(xml).toContain('catalogocuentas:Catalogo');
        expect(xml).toContain('Version="1.3"');
        expect(xml).toContain(`RFC="${RFC}"`);
        expect(xml).toContain('Mes="06"');
        expect(xml).toContain('Anio="2026"');

        // A bank account: grouping code 102.01, level 2, debit nature, child of 102.
        expect(xml).toContain('CodAgrup="102.01"');
        expect(xml).toContain('NumCta="102.01"');
        expect(xml).toContain('Desc="Bancos nacionales"');
        expect(xml).toContain('Nivel="2"');
        expect(xml).toContain('SubCtaDe="102"');
        expect(xml).toMatch(/NumCta="102\.01"[^>]*Natur="D"/);
        // A liability increases on the credit side.
        expect(xml).toMatch(/NumCta="201\.01"[^>]*Natur="A"/);
      }));

    it('refuses to build a catalogue with an unmapped account rather than filing a blank code', () =>
      db.asTenant(organizationId, async () => {
        await db.uow
          .getRepository(Account)
          .update({ id: account['revenue'] }, { fiscalGroupingCode: null });

        // The SAT rejects the upload; discovering that at the Buzón Tributario on the deadline is a
        // worse way to learn it. The message names how many and gives one example.
        await expect(returns.generate(organizationId, 'catalogo', period)).rejects.toMatchObject({
          messageKey: 'compliance.count_account_have_no_sat_grouping',
        });
      }));

    it('refuses to build anything for a taxpayer with no RFC', () =>
      db.asTenant(organizationId, async () => {
        await db.admin.getRepository(Organization).update({ id: organizationId }, { taxId: null });

        await expect(returns.generate(organizationId, 'catalogo', period)).rejects.toMatchObject({
          messageKey: 'compliance.organization_has_no_rfc_file_sat',
        });
      }));
  });

  describe('Balanza de comprobación', () => {
    it('states the opening balance, the month and the closing balance in each account', () =>
      db.asTenant(organizationId, async () => {
        await post('2026-05-20', 'Venta de mayo', [
          { accountId: account['bank'], debit: 10_000 },
          { accountId: account['revenue'], credit: 10_000 },
        ]);
        await post('2026-06-10', 'Venta de junio', [
          { accountId: account['bank'], debit: 4_000 },
          { accountId: account['revenue'], credit: 4_000 },
        ]);
        await post('2026-06-20', 'Pago a proveedor', [
          { accountId: account['payable'], debit: 1_500 },
          { accountId: account['bank'], credit: 1_500 },
        ]);

        const xml = (await returns.generate(organizationId, 'balanza', period)).body;

        expect(xml).toContain('BCE:Balanza');
        expect(xml).toContain('TipoEnvio="N"');
        // The bank: opened June at 10,000, took 4,000 in and 1,500 out, closed at 12,500.
        expect(xml).toMatch(
          /NumCta="102\.01"\s+SaldoIni="10000\.00"\s+Debe="4000\.00"\s+Haber="1500\.00"\s+SaldoFin="12500\.00"/,
        );
        // Revenue in the SAT's own sense: a credit balance is stated positive, not as −14,000.
        expect(xml).toMatch(
          /NumCta="401\.01"\s+SaldoIni="10000\.00"\s+Debe="0\.00"\s+Haber="4000\.00"\s+SaldoFin="14000\.00"/,
        );
      }));

    it('leaves out an account that neither carried a balance nor moved', () =>
      db.asTenant(organizationId, async () => {
        await post('2026-06-10', 'Venta de junio', [
          { accountId: account['bank'], debit: 4_000 },
          { accountId: account['revenue'], credit: 4_000 },
        ]);

        const xml = (await returns.generate(organizationId, 'balanza', period)).body;

        // Filing every account in the chart with four zeroes is a larger file that says less.
        expect(xml).not.toContain('NumCta="201.01"');
        expect(xml).toContain('NumCta="102.01"');
      }));

    it('carries the correction date only on a complementary filing', () =>
      db.asTenant(organizationId, async () => {
        await post('2026-06-10', 'Venta', [
          { accountId: account['bank'], debit: 1_000 },
          { accountId: account['revenue'], credit: 1_000 },
        ]);

        const ordinary = (await returns.generate(organizationId, 'balanza', period, { fechaModBal: '2026-07-15' })).body;
        const complementary = (
          await returns.generate(organizationId, 'balanza', period, { tipoEnvio: 'C', fechaModBal: '2026-07-15' })
        ).body;

        // The SAT rejects `FechaModBal` on an ordinary filing, which is why it is not simply always
        // written.
        expect(ordinary).not.toContain('FechaModBal');
        expect(complementary).toContain('TipoEnvio="C"');
        expect(complementary).toContain('FechaModBal="2026-07-15"');
      }));
  });

  describe('Pólizas del periodo', () => {
    it("uses the ledger's own consecutive as NumUnIdenPol and lists every line", () =>
      db.asTenant(organizationId, async () => {
        await post('2026-06-10', 'Venta de contado', [
          { accountId: account['bank'], debit: 4_000, description: 'Depósito' },
          { accountId: account['revenue'], credit: 4_000, description: 'Ingreso' },
        ]);

        const xml = (await returns.generate(organizationId, 'polizas', period, { numOrden: 'ABC1234567/26' })).body;

        expect(xml).toContain('PLZ:Polizas');
        expect(xml).toContain('TipoSolicitud="AF"');
        // Gap-free, per journal, per fiscal year — allocated inside the posting transaction. This is
        // the requirement that normally forces a ledger rewrite, and it was already satisfied.
        expect(xml).toContain('NumUnIdenPol="DIARIO-2026-000001"');
        expect(xml).toContain('Fecha="2026-06-10"');
        expect(xml).toContain('Concepto="Venta de contado"');
        expect(xml).toMatch(/NumCta="102\.01"[^>]*Debe="4000\.00" Haber="0\.00"/);
        expect(xml).toMatch(/NumCta="401\.01"[^>]*Debe="0\.00" Haber="4000\.00"/);
        expect(xml).toContain('DesCta="Bancos nacionales"');
      }));

    it('leaves out an entry from another month', () =>
      db.asTenant(organizationId, async () => {
        await post('2026-05-20', 'Venta de mayo', [
          { accountId: account['bank'], debit: 1_000 },
          { accountId: account['revenue'], credit: 1_000 },
        ]);
        await post('2026-06-10', 'Venta de junio', [
          { accountId: account['bank'], debit: 2_000 },
          { accountId: account['revenue'], credit: 2_000 },
        ]);

        const xml = (await returns.generate(organizationId, 'polizas', period, { numOrden: 'ABC1234567/26' })).body;

        expect(xml).toContain('Concepto="Venta de junio"');
        expect(xml).not.toContain('Concepto="Venta de mayo"');
      }));

    it('writes the order number only for the procedures that carry one', () =>
      db.asTenant(organizationId, async () => {
        await post('2026-06-10', 'Venta', [
          { accountId: account['bank'], debit: 1_000 },
          { accountId: account['revenue'], credit: 1_000 },
        ]);

        // `NumOrden` belongs to the audits (AF, FC); `NumTramite` to a refund (DE) or an offset (CO).
        // Writing the wrong one, or both, is a rejected upload.
        const audit = (
          await returns.generate(organizationId, 'polizas', period, {
            tipoSolicitud: 'AF',
            numOrden: 'ABC1234567/26',
            numTramite: 'IGNORADO',
          })
        ).body;
        expect(audit).toContain('NumOrden="ABC1234567/26"');
        expect(audit).not.toContain('NumTramite');

        const refund = (
          await returns.generate(organizationId, 'polizas', period, {
            tipoSolicitud: 'DE',
            numTramite: 'TR-2026-9',
            numOrden: 'IGNORADO',
          })
        ).body;
        expect(refund).toContain('NumTramite="TR-2026-9"');
        expect(refund).not.toContain('NumOrden');

        // A fiscalización compulsa is an audit: it answers an order, not a procedure.
        const compulsa = (
          await returns.generate(organizationId, 'polizas', period, {
            tipoSolicitud: 'FC',
            numOrden: 'ABC1234567/26',
            numTramite: 'IGNORADO',
          })
        ).body;
        expect(compulsa).toContain('NumOrden="ABC1234567/26"');
        expect(compulsa).not.toContain('NumTramite');

        // A compensación is a procedure the taxpayer started: it answers its procedure number.
        const offset = (
          await returns.generate(organizationId, 'polizas', period, {
            tipoSolicitud: 'CO',
            numTramite: 'CO123456789012',
            numOrden: 'IGNORADO',
          })
        ).body;
        expect(offset).toContain('NumTramite="CO123456789012"');
        expect(offset).not.toContain('NumOrden');
      }));
  });
});
