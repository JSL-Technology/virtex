import { ConfigService } from '@nestjs/config';
import { setCompanySettings } from './common/database/testing/company-settings';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AccountsPayableService } from './accounts-payable/accounts-payable.service';
import { CreateVendorBillDto } from './accounts-payable/dto/create-vendor-bill.dto';
import { VendorBill, VendorBillStatus } from './accounts-payable/entities/vendor-bill.entity';
import { VendorDebitNote } from './accounts-payable/entities/vendor-debit-note.entity';
import { PurchaseFiscalRecordsProvider } from './accounts-payable/purchase-fiscal-records.provider';
import { SelfIssuedBillsService } from './accounts-payable/self-issued-bills.service';
import { ChangeAuditAdapter } from './audit/access-audit.adapter';
import { AuditTrailService } from './audit/audit.service';
import { AuditLog } from './audit/entities/audit-log.entity';
import { AccountBalancesService } from './chart-of-accounts/account-balances.service';
import {
  AppRoleHarness,
  describeWithDb,
  openAppRoleHarness,
  purgeFiscalRecords,
} from './common/database/testing/integration-db';
import { createTestTaxpayer } from './common/database/testing/test-taxpayer';
import { IssuedFiscalNumbersRegistry } from './contracts/fiscal-records/issued-fiscal-numbers.registry';
import { PurchaseFiscalRecordsRegistry } from './contracts/fiscal-records/purchase-fiscal-records.registry';
import { ReceivedDocumentAnswerRegistry } from './contracts/fiscal-records/received-document-answer.contract';
import { SelfIssuedPurchaseRegistry } from './contracts/fiscal-records/self-issued-purchase.contract';
import { testExchangeRateResolver } from './currencies/exchange-rate-resolver.testing';
import { DgiiSchemaValidatorService } from './einvoicing/regimes/do/dgii-schema-validator.service';
import { DgiiRegimeAdapter } from './einvoicing/regimes/do/dgii.adapter';
import { EcfValidatorService } from './einvoicing/regimes/do/ecf-validator.service';
import { EcfXmlBuilderService } from './einvoicing/regimes/do/ecf-xml-builder.service';
import type { FiscalTransmissionResult, SealedFiscalDocument } from './einvoicing/regimes/fiscal-regime.types';
import { AuthorityConductService } from './einvoicing/services/authority-conduct.service';
import { CertificateVaultService } from './einvoicing/services/certificate-vault.service';
import { ContingencyReplacementsService } from './einvoicing/services/contingency-replacements.service';
import { FiscalContingencyService } from './einvoicing/services/fiscal-contingency.service';
import { FiscalRangeService } from './einvoicing/services/fiscal-range.service';
import { FiscalRejectionService } from './einvoicing/services/fiscal-rejection.service';
import { FiscalSubmissionService } from './einvoicing/services/fiscal-submission.service';
import { SelfIssuedPurchaseDocumentsService } from './einvoicing/services/self-issued-purchase-documents.service';
import { WithholdingResolverService } from './localization/fiscal/withholding-resolver.service';
import { VendorBillFiguresService } from './accounts-payable/vendor-bill-figures.service';
import { JournalEntryAttachment } from './journal-entries/entities/journal-entry-attachment.entity';
import { JournalEntry } from './journal-entries/entities/journal-entry.entity';
import { JournalEntriesService } from './journal-entries/journal-entries.service';
import { JournalEntryNumberingService } from './journal-entries/journal-entry-numbering.service';
import { AfterCommitService } from './shared/after-commit/after-commit.service';
import { accountDeterminationFor, ledgerPostingFor } from './journal-entries/contracts/ledger-posting.testing';
import { numberSeriesFor } from './shared/number-series/number-series.testing';
import { paymentTermsFor } from './payment-terms/contracts/payment-terms.testing';
import { taxCalculationFor } from './taxes/contracts/tax-calculation.testing';

/**
 * QA-01 / R-02: the documents a company issues ITSELF for a purchase — E41, E43, E47 — from the bill
 * to the XML, against PostgreSQL.
 *
 * It lives at the composition root because it is the one place that knows both sides: Purchasing,
 * which posts the bill, and electronic invoicing, which numbers, builds and sends its document. In
 * the product they meet only through `SelfIssuedPurchaseRegistry`, as here. Everything that decides
 * is the real one — the posting, the ranges, the outbox, the DGII builder, its rules and its XSD —
 * and only the exchange is stood in for: the certificate, the signature and the DGII's answer.
 */
describeWithDb('the documents a company issues itself for a purchase (QA-01)', () => {
  jest.setTimeout(120_000);

  /** Two people with a valid cédula and one with none; the second is the first corrected. */
  const CEDULA = '00100000017';
  /** The company's RNC, drawn for each test: a fixed one is shared with other suites (`UQ_organizations_tax_id_country`). */
  let RNC: string;

  let db: AppRoleHarness;
  let payables: AccountsPayableService;
  let bills: SelfIssuedBillsService;
  let submissions: FiscalSubmissionService;
  let ranges: FiscalRangeService;
  let records: PurchaseFiscalRecordsProvider;
  let contingencies: FiscalContingencyService;
  let replacements: ContingencyReplacementsService;
  let organizationId: string;
  let expense: string;
  let informal: string;
  let abroad: string;
  let company: string;
  let today: string;
  /** What the approval workflow answers when a bill is submitted: nothing, or a request to wait for. */
  let approval: { id: string } | null = null;
  /** The XML of every document sent, in order, and what the DGII answers to each. */
  let sent: string[] = [];
  let verdict: FiscalTransmissionResult = { status: 'ACCEPTED', messages: [] };

  const SELLER_ACCOUNTS = [
    ['1160', 'ASSET', 'CURRENT_ASSET', 'DEBIT', 'TAX_RECEIVABLE'],
    ['2101', 'LIABILITY', 'CURRENT_LIABILITY', 'CREDIT', 'ACCOUNTS_PAYABLE'],
    ['2140', 'LIABILITY', 'CURRENT_LIABILITY', 'CREDIT', 'WITHHOLDING_PAYABLE'],
    ['5101', 'EXPENSE', 'OPERATING_EXPENSE', 'DEBIT', null],
  ] as const;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    const adapter = new DgiiRegimeAdapter(
      {} as never,
      { sign: (xml: string) => xml, securityCode: () => 'Ab3dE9' } as never,
      new EcfXmlBuilderService(),
      new EcfValidatorService(),
      {} as never,
      {} as never,
      { environmentFor: async () => 'TesteCF', httpTimeoutMs: 1_000, endpointsFor: async () => ({ timbre: 'https://timbre.test', timbreConsumo: 'https://timbre.test' }) } as never,
      {} as never,
      {} as never,
      new DgiiSchemaValidatorService(),
    );
    jest.spyOn(adapter, 'loadCertificate').mockResolvedValue({} as never);
    jest.spyOn(adapter, 'isTransmissionConfigured').mockResolvedValue(true);
    jest.spyOn(adapter, 'transmit').mockImplementation(async (document: SealedFiscalDocument) => {
      sent.push(document.payload);
      return { ...verdict, trackingId: `00000000-0000-4000-8000-${String(sent.length).padStart(12, '0')}` } as FiscalTransmissionResult;
    });
    const regimes = { forCountry: (country: string | null) => ((country ?? '').toUpperCase() === 'DO' ? adapter : null) };

    const registry = new SelfIssuedPurchaseRegistry();
    const issuedNumbers = new IssuedFiscalNumbersRegistry();
    // The other two kinds of document that carry numbers of these ranges; this company has none.
    for (const sourceName of ['invoice', 'pos']) issuedNumbers.register({ sourceName, countWithin: async () => 0 });
    const vault = new CertificateVaultService({ get: () => 'clave-de-pruebas-suficientemente-larga' } as unknown as ConfigService);
    ranges = new FiscalRangeService(vault, issuedNumbers);
    submissions = new FiscalSubmissionService(
      db.uow,
      regimes as never,
      { t: (key: string) => key } as never,
      { isConfigured: async () => true } as never,
      new AuthorityConductService(db.uow),
      registry,
    );
    contingencies = new FiscalContingencyService(db.uow);
    new SelfIssuedPurchaseDocumentsService(
      db.uow,
      registry,
      ranges,
      { assertReadyToSign: async () => undefined } as never,
      submissions,
      new FiscalRejectionService(db.uow, ranges),
      contingencies,
    ).onModuleInit();

    replacements = new ContingencyReplacementsService(
      db.uow,
      ranges,
      submissions,
      regimes as never,
      new FiscalRejectionService(db.uow, ranges),
      { assertReadyToSign: async () => undefined } as never,
    );

    const afterCommit = new AfterCommitService(db.app);
    afterCommit.onModuleInit();
    bills = new SelfIssuedBillsService(db.uow, registry, issuedNumbers, afterCommit);
    bills.onModuleInit();
    const workflows = { startApprovalProcess: async () => approval, announcePending: async () => undefined };
    const entries = new JournalEntriesService(
      db.uow.getRepository(JournalEntry),
      db.uow.getRepository(JournalEntryAttachment),
      db.uow,
      {} as never,
      {} as never,
      { startApprovalProcess: async () => null, announcePending: async () => undefined } as never,
      new EventEmitter2(),
      { enforceLimit: async () => undefined } as never,
      new JournalEntryNumberingService(numberSeriesFor(db.uow)),
      new ChangeAuditAdapter(new AuditTrailService(db.uow.getRepository(AuditLog))),
      testExchangeRateResolver(db.uow),
    );
    payables = new AccountsPayableService(
      db.uow.getRepository(VendorBill),
      // The contracts as the application wires them, over the real engine (ARQ-02).
      ledgerPostingFor(db.uow, entries),
      accountDeterminationFor(),
      db.uow,
      new EventEmitter2(),
      afterCommit,
      workflows as never,
      { enforce: async () => ({ isExceeded: false }) } as never,
      testExchangeRateResolver(db.uow),
      new AccountBalancesService(db.uow),
      new VendorBillFiguresService(new WithholdingResolverService(), testExchangeRateResolver(db.uow), taxCalculationFor()),
      { holdGoods: async () => undefined, receiveGoods: async () => ({ journalEntryId: null, stocked: [], warehouseId: null }), returnGoods: async () => null, absorbReceivedCostDifferences: async () => [] } as never,
      numberSeriesFor(db.uow),
      paymentTermsFor(db.uow),
      bills,
      new ReceivedDocumentAnswerRegistry(),
    );
    records = new PurchaseFiscalRecordsProvider(db.uow.getRepository(VendorBill), db.uow.getRepository(VendorDebitNote), new PurchaseFiscalRecordsRegistry(), bills);
  });

  beforeEach(async () => {
    approval = null;
    sent = [];
    verdict = { status: 'ACCEPTED', messages: [] };
    ({ id: organizationId, taxId: RNC } = await createTestTaxpayer(db.admin, 'QA-Compras'));
    await db.admin.query(
      `UPDATE organizations SET legal_name = 'Emisor QA SRL', address = 'Av. Winston Churchill 1' WHERE id = $1`,
      [organizationId],
    );
    [{ today }] = await db.admin.query(`SELECT to_char(now() AT TIME ZONE 'America/Santo_Domingo', 'YYYY-MM-DD') AS today`);
    const accounts = new Map<string, string>();
    for (const [code, type, category, nature, role] of SELLER_ACCOUNTS) {
      const [row] = await db.admin.query(
        `INSERT INTO accounts (organization_id, code, name, type, category, nature, system_role, "isPostable", "isActive", version, effective_from)
         VALUES ($1, $2, $3, $4, $5, $6, $7, true, true, 1, '2000-01-01') RETURNING id`,
        [organizationId, code, JSON.stringify({ es: code }), type, category, nature, role],
      );
      accounts.set(code, row.id);
    }
    expense = accounts.get('5101') as string;
    // Each setting where it lives (ARQ-03), read and then saved: the database creates the domains'
    // rows with the general one while the previous version still writes there (1790140600000).
    await setCompanySettings(db.admin, organizationId, { baseCurrency: 'DOP', defaultAccountsPayableId: accounts.get('2101') });
    await db.admin.query(`INSERT INTO ledgers (organization_id, name, currency, is_default, "isActive") VALUES ($1, 'Principal', 'DOP', true, true)`, [organizationId]);
    await db.admin.query(`INSERT INTO journals (organization_id, code, name, type) VALUES ($1, 'COMPRAS', 'Compras', 'PURCHASES')`, [organizationId]);
    const year = today.slice(0, 4);
    await db.admin.query(
      `INSERT INTO accounting_periods (organization_id, name, start_date, end_date, status) VALUES ($1, 'Año', $2, $3, 'OPEN')`,
      [organizationId, `${year}-01-01`, `${year}-12-31`],
    );
    const supplier = async (name: string, taxId: string | null, kind: string | null, country: string, document: string | null): Promise<string> => {
      const [row] = await db.admin.query(
        `INSERT INTO suppliers (organization_id, name, "taxId", taxpayer_type, country, identity_document_type_code, identity_document_country)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [organizationId, name, taxId, kind, country, document, document ? country : null],
      );
      return row.id;
    };
    informal = await supplier('Juana Pérez', CEDULA, 'INDIVIDUAL', 'DO', 'CEDULA');
    abroad = await supplier('Cloud Inc.', '98-7654321', null, 'US', 'EIN');
    company = await supplier('Suplidora SRL', '130862346', 'COMPANY', 'DO', 'RNC');
  });

  afterEach(async () => {
    // A transmission runs after the commit and on its own connection: let it finish first.
    await new Promise((resolve) => setTimeout(resolve, 50));
    await purgeFiscalRecords(db.admin, [
      [`DELETE FROM fiscal_reusable_numbers WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM fiscal_submission_rejections WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM fiscal_submissions WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM vendor_bills WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM organizations WHERE id = $1`, [organizationId]],
    ]);
  });

  afterAll(async () => {
    await db?.close();
  });

  const register = (documentType: string) =>
    db.uow.transaction((manager) =>
      ranges.register(manager, {
        organizationId,
        countryCode: 'DO',
        documentType,
        startsAt: 1,
        endsAt: 100,
        validUntil: `${Number(today.slice(0, 4)) + 1}-12-31`,
        today,
      }),
    );
  const cursor = async (documentType: string): Promise<string> =>
    (await db.admin.query(`SELECT current_sequence::text AS at FROM fiscal_document_ranges WHERE organization_id = $1 AND document_type = $2`, [organizationId, documentType]))[0].at;
  const draft = (dto: Partial<CreateVendorBillDto>) =>
    payables.create(
      {
        vendorId: informal,
        date: today,
        dueDate: today,
        fiscalAttributes: { purchaseCategory: '02' },
        selfIssuedDocumentType: 'E41',
        lines: [{ product: 'Reparación de aire', quantity: 1, unitPrice: 10_000, taxRate: 0.18, expenseAccountId: expense }],
        ...dto,
      } as CreateVendorBillDto,
      organizationId,
    );
  const user = '00000000-0000-4000-8000-0000000000aa';
  const submit = (id: string) => payables.submitForApproval(id, organizationId, user);
  const stored = (id: string) => db.admin.getRepository(VendorBill).findOneByOrFail({ id });
  /** The document's submission, once the transmission that follows the commit has settled it. */
  const settled = async (id: string, status: string) => {
    for (let i = 0; i < 100; i++) {
      const [row] = await db.admin.query(`SELECT status, fiscal_number, tracking_id, last_error FROM fiscal_submissions WHERE vendor_bill_id = $1`, [id]);
      if (row?.status === status) return row;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const [row] = await db.admin.query(`SELECT status, last_error, messages, refusal FROM fiscal_submissions WHERE vendor_bill_id = $1`, [id]);
    throw new Error(`El comprobante no llegó a ${status}: ${JSON.stringify(row)}`);
  };
  const submissionsOf = async () => (await db.admin.query(`SELECT 1 FROM fiscal_submissions WHERE organization_id = $1`, [organizationId])).length;

  it('E41: buying from an informal supplier numbers, builds and sends the document, with what was withheld', () =>
    db.asTenant(organizationId, async () => {
      await register('E41');
      const bill = await draft({});
      // A draft holds no number: nothing has been issued.
      expect(bill).toMatchObject({ supplierFiscalNumber: null, status: VendorBillStatus.DRAFT });

      await submit(bill.id);

      const posted = await stored(bill.id);
      expect(posted).toMatchObject({
        status: VendorBillStatus.OPEN,
        supplierFiscalNumber: 'E410000000001',
        selfIssuedDocumentType: 'E41',
        fiscalSequence: 1,
        fiscalSeries: '',
      });
      await settled(bill.id, 'ACCEPTED');
      const [xml] = sent;
      expect(xml).toContain('<TipoeCF>41</TipoeCF>');
      expect(xml).toContain('<eNCF>E410000000001</eNCF>');
      expect(xml).toContain(`<RNCEmisor>${RNC}</RNCEmisor>`);
      expect(xml).toContain(`<RNCComprador>${CEDULA}</RNCComprador>`);
      expect(xml).toContain('<RazonSocialComprador>Juana Pérez</RazonSocialComprador>');
      // 10,000 + 1,800 of ITBIS; 100 % of the ITBIS (NG 02-05) and the ISR of a fee (art. 309) withheld,
      // at the rate in force on the bill's date.
      const withheld = Number(posted.incomeTaxWithheld);
      expect(withheld).toBeGreaterThan(0);
      expect(xml).toContain('<MontoTotal>11800.00</MontoTotal>');
      expect(xml).toContain('<TotalITBISRetenido>1800.00</TotalITBISRetenido>');
      expect(xml).toContain(`<TotalISRRetencion>${withheld.toFixed(2)}</TotalISRRetencion>`);
      // The entry names the document that backs it.
      const entry: Array<{ text: string }> = await db.admin.query(
        `SELECT row_to_json(e)::text AS text FROM journal_entries e WHERE e.organization_id = $1`,
        [organizationId],
      );
      expect(entry).toHaveLength(1);
      expect(entry[0].text).toContain('E410000000001');
    }));

  it('E41: goods from an informal supplier declare all their ITBIS withheld (NG 05-19), and no ISR', () =>
    db.asTenant(organizationId, async () => {
      await register('E41');
      const bill = await draft({ lines: [{ product: 'Sillas', quantity: 5, unitPrice: 500, taxRate: 0.18, nature: 'GOODS', expenseAccountId: expense }] as never });
      expect(await stored(bill.id)).toMatchObject({ taxWithheld: 450, incomeTaxWithheld: 0, withholdingRegimeCodes: ['DO-ITBIS-100-COMPRAS'] });
      await submit(bill.id);
      await settled(bill.id, 'ACCEPTED');
      const [{ payload: xml }] = await db.admin.query(`SELECT payload FROM fiscal_submissions WHERE vendor_bill_id = $1`, [bill.id]);
      expect(xml).toContain('<TotalITBISRetenido>450.00</TotalITBISRetenido>');
    }));

  it('E43: minor expenses are exempt without being told, and name nobody', () =>
    db.asTenant(organizationId, async () => {
      await register('E43');
      const bill = await draft({
        vendorId: company,
        selfIssuedDocumentType: 'E43',
        lines: [{ product: 'Peaje', quantity: 1, unitPrice: 100, expenseAccountId: expense }],
      } as Partial<CreateVendorBillDto>);
      await submit(bill.id);
      await settled(bill.id, 'ACCEPTED');
      expect((await stored(bill.id)).supplierFiscalNumber).toBe('E430000000001');
      expect(sent[0]).toContain('<TipoeCF>43</TipoeCF>');
      expect(sent[0]).toContain('<MontoExento>100.00</MontoExento>');
      expect(sent[0]).not.toContain('Comprador>');
    }));

  it('E47: a payment abroad names the supplier by its own identifier', () =>
    db.asTenant(organizationId, async () => {
      await register('E47');
      const bill = await draft({
        vendorId: abroad,
        selfIssuedDocumentType: 'E47',
        lines: [{ product: 'Suscripción', quantity: 1, unitPrice: 5_000, expenseAccountId: expense }],
      } as Partial<CreateVendorBillDto>);
      await submit(bill.id);
      await settled(bill.id, 'ACCEPTED');
      expect((await stored(bill.id)).supplierFiscalNumber).toBe('E470000000001');
      expect(sent[0]).toContain('<TipoeCF>47</TipoeCF>');
      expect(sent[0]).toContain('<IdentificadorExtranjero>987654321</IdentificadorExtranjero>');
    }));

  it('without an authorised range the bill is not posted, and nothing of it is left', () =>
    db.asTenant(organizationId, async () => {
      const bill = await draft({});
      await expect(submit(bill.id)).rejects.toMatchObject({ messageKey: 'einvoicing.no_active_authorized_range_document_type' });
      expect(await stored(bill.id)).toMatchObject({ status: VendorBillStatus.DRAFT, supplierFiscalNumber: null, fiscalSequence: null });
      expect(await submissionsOf()).toBe(0);
      expect(sent).toHaveLength(0);
    }));

  it('a bill that waits for an approval is rehearsed first: no number is spent until somebody approves', () =>
    db.asTenant(organizationId, async () => {
      await register('E41');
      const before = await cursor('E41');
      const bill = await draft({});
      approval = { id: '00000000-0000-4000-8000-0000000000bb' };

      expect((await submit(bill.id)).status).toBe(VendorBillStatus.PENDING_APPROVAL);
      expect(await stored(bill.id)).toMatchObject({ supplierFiscalNumber: null, fiscalSequence: null });
      expect(await cursor('E41')).toBe(before);
      expect(await submissionsOf()).toBe(0);

      // Approved: the same posting the approval handler runs.
      await db.uow.transaction(async (manager) => {
        const pending = await manager.findOneOrFail(VendorBill, { where: { id: bill.id }, relations: ['lines', 'vendor'] });
        await payables.postApprovedBill(manager, pending, organizationId, user);
      });
      await settled(bill.id, 'ACCEPTED');
      expect((await stored(bill.id)).supplierFiscalNumber).toBe('E410000000001');
    }));

  it('a bill whose document could not be issued is not sent to an approver', () =>
    db.asTenant(organizationId, async () => {
      const bill = await draft({});
      approval = { id: '00000000-0000-4000-8000-0000000000bb' };
      await expect(submit(bill.id)).rejects.toMatchObject({ messageKey: 'einvoicing.no_active_authorized_range_document_type' });
      expect((await stored(bill.id)).status).toBe(VendorBillStatus.DRAFT);
    }));

  it('submitted twice at once, it is posted once and issued once', async () => {
    const bill = await db.asTenant(organizationId, async () => {
      await register('E41');
      return draft({});
    });
    // Two people at once are two connections, each in the company's own unit of work.
    const outcomes = await Promise.allSettled([db.asTenant(organizationId, () => submit(bill.id)), db.asTenant(organizationId, () => submit(bill.id))]);
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    await settled(bill.id, 'ACCEPTED');
    expect(await submissionsOf()).toBe(1);
    expect(await db.admin.query(`SELECT 1 FROM journal_entries WHERE organization_id = $1`, [organizationId])).toHaveLength(1);
  });

  describe('once the DGII has answered', () => {
    it('accepted, the bill can no longer be voided', () =>
      db.asTenant(organizationId, async () => {
        await register('E41');
        const bill = await draft({});
        await submit(bill.id);
        await settled(bill.id, 'ACCEPTED');
        await expect(payables.voidBill(bill.id, organizationId, { reason: 'Error de captura' }, user)).rejects.toMatchObject({
          messageKey: 'einvoicing.self_issued_document_received',
        });
        expect((await stored(bill.id)).status).toBe(VendorBillStatus.OPEN);
      }));

    it('rejected, it backs nothing in the returns until it is reissued, corrected, under a new number', () =>
      db.asTenant(organizationId, async () => {
        await register('E41');
        verdict = { status: 'REJECTED', messages: ['RNC comprador no válido'] };
        const bill = await draft({});
        await submit(bill.id);
        await settled(bill.id, 'REJECTED');

        const month = { from: `${today.slice(0, 7)}-01`, to: today };
        const filed = () => records.fiscalDocuments({ organizationId, ...month });
        expect(await filed()).toEqual([expect.objectContaining({ fiscalNumber: 'E410000000001', withoutValidDocument: true, taxWithheld: 1_800 })]);
        expect((await payables.findAll(organizationId))[0].selfIssuedStanding).toMatchObject({ status: 'REJECTED', cause: 'REJECTED' });

        await db.admin.query(`UPDATE suppliers SET name = 'Juana Pérez Mora' WHERE id = $1`, [informal]);
        verdict = { status: 'ACCEPTED', messages: [] };
        const document = await payables.reissueSelfIssuedDocument(bill.id, organizationId, 'Nombre corregido', user);
        expect(document?.rejections).toEqual([expect.objectContaining({ fiscalNumber: 'E410000000001', resolution: 'REISSUED' })]);
        await settled(bill.id, 'ACCEPTED');

        const reissued = await stored(bill.id);
        expect(reissued.supplierFiscalNumber).toBe((await payables.selfIssuedDocument(bill.id, organizationId))?.fiscalNumber);
        expect(sent[1]).toContain(`<eNCF>${reissued.supplierFiscalNumber}</eNCF>`);
        expect(sent[1]).toContain('Juana Pérez Mora');
        expect(await filed()).toEqual([expect.objectContaining({ fiscalNumber: reissued.supplierFiscalNumber, withoutValidDocument: false })]);
      }));

    it('rejected, the bill can be voided and its document is withdrawn with it', () =>
      db.asTenant(organizationId, async () => {
        await register('E41');
        verdict = { status: 'REJECTED', messages: ['RNC comprador no válido'] };
        const bill = await draft({});
        await submit(bill.id);
        await settled(bill.id, 'REJECTED');
        await payables.voidBill(bill.id, organizationId, { reason: 'Compra no realizada' }, user);
        expect((await stored(bill.id)).status).toBe(VendorBillStatus.VOID);
        // The number stays spent on a document the DGII rejected; its record says how it ended.
        const document = await payables.selfIssuedDocument(bill.id, organizationId);
        expect(document?.rejections).toEqual([expect.objectContaining({ fiscalNumber: 'E410000000001', resolution: 'ANNULLED' })]);
      }));
  });

  describe('what cannot be backed by one', () => {
    const refused = (dto: Partial<CreateVendorBillDto>, messageKey: string) => expect(draft(dto)).rejects.toMatchObject({ messageKey });

    it('a supplier the DGII knows as a taxpayer: it issues its own', () =>
      db.asTenant(organizationId, () => refused({ vendorId: company }, 'accounts_payable.self_issued_document_supplier_registered')));

    it('a payment abroad to a local supplier, and a local purchase from one abroad', () =>
      db.asTenant(organizationId, async () => {
        await refused({ selfIssuedDocumentType: 'E47', lines: [{ product: 'X', quantity: 1, unitPrice: 1, expenseAccountId: expense }] } as never, 'accounts_payable.self_issued_document_supplier_not_abroad');
        await refused({ vendorId: abroad }, 'accounts_payable.self_issued_document_supplier_abroad');
      }));

    it('a number typed beside it, and a tax its lines do not produce', () =>
      db.asTenant(organizationId, async () => {
        await refused({ supplierFiscalNumber: 'E310000000009' }, 'accounts_payable.self_issued_document_number_is_drawn');
        await refused({ selfIssuedDocumentType: 'E43', vendorId: company }, 'accounts_payable.self_issued_document_exempt');
      }));

    it('a type the DGII does not define for a purchase', () =>
      db.asTenant(organizationId, () => refused({ selfIssuedDocumentType: 'E31' }, 'einvoicing.self_issued_document_not_offered')));
  });

  it('an E41 typed as the supplier’s number is refused — the QA finding — unless it was issued with another system', () =>
    db.asTenant(organizationId, async () => {
      const typed = { selfIssuedDocumentType: undefined, supplierFiscalNumber: 'E410000000077' };
      await expect(draft(typed)).rejects.toMatchObject({ messageKey: 'accounts_payable.self_issued_document_typed' });

      const bill = await draft({ ...typed, issuedElsewhere: true });
      await submit(bill.id);
      expect(await stored(bill.id)).toMatchObject({ status: VendorBillStatus.OPEN, supplierFiscalNumber: 'E410000000077', issuedElsewhere: true });
      // Issued already: nothing is sent for it.
      expect(await submissionsOf()).toBe(0);
    }));

  it('a B11 typed by a company that already issues e-CF is refused, unless the paper was good that day or came from another system', () =>
    db.asTenant(organizationId, async () => {
      const on = (date: string, number: string) =>
        ({
          selfIssuedDocumentType: undefined,
          supplierFiscalNumber: number,
          date,
          dueDate: date,
          // Each of another amount: two alike would be asked about as a duplicate.
          lines: [{ product: 'Reparación', quantity: 1, unitPrice: Number(number.slice(-4)), taxRate: 0.18, expenseAccountId: expense }],
        }) as Partial<CreateVendorBillDto>;
      // It has a range of E41 and has sent nothing yet: it is not an electronic issuer.
      await register('E41');
      await expect(draft(on(today, 'B1100000091'))).resolves.toMatchObject({ supplierFiscalNumber: 'B1100000091' });

      const electronic = await draft({});
      await submit(electronic.id);
      const refused = { messageKey: 'accounts_payable.self_issued_document_on_paper', params: expect.objectContaining({ document: 'B1100000092', electronic: 'E41' }) };
      await expect(draft(on(today, 'B1100000092'))).rejects.toMatchObject(refused);
      // Entered now, but written before its first electronic document.
      const threeDaysBefore = new Date(Date.parse(`${today}T00:00:00Z`) - 3 * 86_400_000).toISOString().slice(0, 10);
      await expect(draft(on(threeDaysBefore, 'B1100000093'))).resolves.toBeDefined();
      await expect(draft({ ...on(today, 'B1100000092'), issuedElsewhere: true })).resolves.toMatchObject({ issuedElsewhere: true });

      // Written on a day of a contingency it declared, though it is recorded once that is over.
      const declared = await contingencies.declare(organizationId, null, {
        scope: 'TOTAL' as never,
        reason: 'Falla del sistema de facturación',
        startedAt: new Date(Date.now() - 60_000),
      });
      await contingencies.end(organizationId, declared.id, null, {});
      await expect(draft(on(today, 'B1100000094'))).resolves.toBeDefined();
    }));

  describe('a purchase documented on paper during a contingency (R-03; Decreto 587-24, art. 41)', () => {
    /** Entered as before e-CF: the B11 typed in the bill, and its ITBIS stated as a total. */
    const paperBill = async (dto: Partial<CreateVendorBillDto> = {}) => {
      const bill = await draft({
        selfIssuedDocumentType: undefined,
        supplierFiscalNumber: 'B1100000007',
        // 18 % of 3,000.09 is 540.02; worked out on each line and rounded, it would be 540.03.
        taxAmount: 540.02,
        lines: [1000.03, 1000.03, 1000.03].map((unitPrice, index) => ({ product: `Reparación ${index + 1}`, quantity: 1, unitPrice, expenseAccountId: expense })),
        ...dto,
      } as Partial<CreateVendorBillDto>);
      await submit(bill.id);
      return bill.id;
    };
    const contingency = async () => {
      const declared = await contingencies.declare(organizationId, null, {
        scope: 'TOTAL' as never,
        reason: 'Falla del sistema de facturación',
        startedAt: new Date(Date.now() - 60_000),
      });
      return () => contingencies.end(organizationId, declared.id, null, {});
    };

    it('is replaced with the E41 the DGII would have received, line by line, and the bill keeps its B11', () =>
      db.asTenant(organizationId, async () => {
        await register('E41');
        const end = await contingency();
        const billId = await paperBill();
        await end();

        const { items } = await replacements.list(organizationId);
        expect(items).toEqual([
          expect.objectContaining({ kind: 'PURCHASE', vendorBillId: billId, fiscalNumber: 'B1100000007', electronicType: 'E41', party: 'Juana Pérez', state: 'PENDING' }),
        ]);
        const replaced = await replacements.replace(organizationId, { vendorBillId: billId });
        expect(replaced).toMatchObject({ status: 'ACCEPTED', fiscalNumber: 'E410000000001', replacesFiscalNumber: 'B1100000007' });
        const [xml] = sent;
        expect(xml).toContain('<TipoeCF>41</TipoeCF>');
        expect(xml).toContain('<NCFModificado>B1100000007</NCFModificado>');
        expect(xml).toContain('<CodigoModificacion>4</CodigoModificacion>');
        // The bill states its ITBIS as a total; the e-CF declares it on the line, at the rate that yields it.
        expect(xml).toContain('<MontoTotal>3540.11</MontoTotal>');
        expect(xml).toContain('<ITBIS1>18</ITBIS1>');
        expect(xml).toContain('<TotalITBIS>540.02</TotalITBIS>');
        expect(await stored(billId)).toMatchObject({ supplierFiscalNumber: 'B1100000007', selfIssuedDocumentType: null, fiscalSequence: null });
        // The bill's page says what the document is: the e-CF that replaces its paper number.
        expect(await payables.selfIssuedDocument(billId, organizationId)).toMatchObject({ fiscalNumber: 'E410000000001', replaces: 'B1100000007' });

        // The DGII holds the purchase under the E41: voiding the bill would leave it there.
        await expect(payables.voidBill(billId, organizationId, { reason: 'Compra duplicada' }, user)).rejects.toMatchObject({
          messageKey: 'einvoicing.self_issued_document_received',
          params: { number: 'E410000000001' },
        });
      }));

    it('is voided with a replacement the DGII rejected, whose unspent number the next document takes', () =>
      db.asTenant(organizationId, async () => {
        await register('E41');
        const end = await contingency();
        const billId = await paperBill();
        await end();
        verdict = { status: 'REJECTED', messages: ['RNC comprador no válido'], sequenceConsumed: false };
        await replacements.replace(organizationId, { vendorBillId: billId });
        await payables.voidBill(billId, organizationId, { reason: 'Compra duplicada' }, user);
        expect((await stored(billId)).status).toBe(VendorBillStatus.VOID);
        expect((await replacements.list(organizationId)).items).toEqual([]);

        verdict = { status: 'ACCEPTED', messages: [] };
        const next = await draft({});
        await submit(next.id);
        await settled(next.id, 'ACCEPTED');
        expect((await stored(next.id)).supplierFiscalNumber).toBe('E410000000001');
      }));

    it('spends no number where the purchase could not be declared: the reason names what to correct', () =>
      db.asTenant(organizationId, async () => {
        await register('E41');
        const end = await contingency();
        const billId = await paperBill();
        await end();
        await db.admin.query(`UPDATE suppliers SET "taxId" = '00100000018' WHERE id = $1`, [informal]);
        await expect(replacements.replace(organizationId, { vendorBillId: billId })).rejects.toMatchObject({
          messageKey: 'accounts_payable.self_issued_document_supplier_personal_id',
        });
        expect(await cursor('E41')).toBe('0');
        expect(await submissionsOf()).toBe(0);
      }));
  });
});
