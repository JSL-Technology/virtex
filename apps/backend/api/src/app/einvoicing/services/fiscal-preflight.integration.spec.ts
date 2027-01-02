import { ConfigService } from '@nestjs/config';
import { EntityManager } from 'typeorm';
import {
  AppRoleHarness,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
  purgeFiscalRecords,
} from '../../common/database/testing/integration-db';
import { createTestTaxpayer } from '../../common/database/testing/test-taxpayer';
import { CertificateVaultService } from './certificate-vault.service';
import { FiscalRangeService } from './fiscal-range.service';
import { DOCUMENT_REFUSED, DOCUMENT_REFUSED_BEFORE_ISSUE, FiscalSubmissionService } from './fiscal-submission.service';
import { AuthorityConductService } from './authority-conduct.service';
import { FiscalRejectionService, UnreceivedCause, unreceivedCauseOf } from './fiscal-rejection.service';
import { FiscalSubmission, FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import { DgiiRegimeAdapter } from '../regimes/do/dgii.adapter';
import { EcfXmlBuilderService } from '../regimes/do/ecf-xml-builder.service';
import { EcfValidatorService } from '../regimes/do/ecf-validator.service';
import { DgiiSchemaValidatorService } from '../regimes/do/dgii-schema-validator.service';
import { IssuedFiscalNumbersRegistry } from '../../contracts/fiscal-records/issued-fiscal-numbers.registry';
import { InvoiceIssuedFiscalNumbers } from '../../invoices/issued-fiscal-numbers.source';
import { PosIssuedFiscalNumbers } from '../../pos/issued-fiscal-numbers.source';
import { Invoice, InvoiceStatus, InvoiceType } from '../../invoices/entities/invoice.entity';
import { InvoiceLineItem, TaxTreatment } from '../../invoices/entities/invoice-line-item.entity';
import { SelfIssuedPurchaseRegistry } from '../../contracts/fiscal-records/self-issued-purchase.contract';

/**
 * QA-05 (QA 2026-12-19), against PostgreSQL and the real DGII adapter — its builder, its rule
 * validator and the XSD — with nothing of the exchange: six e-NCF were spent on documents the
 * product's own validator refused after numbering them (an E44 with ITBIS, an E45 with a
 * withholding, an E46 without its buyer), and then sat in error with no way out.
 *
 * Issuance now builds the comprobante inside the transaction that draws its number, so a document
 * the rules refuse is refused there: the 422 names the rules, and the transaction — the number, the
 * invoice and its submission with it — rolls back.
 */
describeWithDb('a document the regime refuses is refused before it is numbered (QA-05)', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let ranges: FiscalRangeService;
  let submissions: FiscalSubmissionService;
  let rejections: FiscalRejectionService;
  let organizationId: string;
  let customerId: string;

  const adapter = new DgiiRegimeAdapter(
    {} as never,
    {} as never,
    new EcfXmlBuilderService(),
    new EcfValidatorService(),
    {} as never,
    {} as never,
    // Where the documents go: the test environment. Nothing is sent from this suite.
    { environmentFor: async () => 'TesteCF', httpTimeoutMs: 1_000 } as never,
    {} as never,
    {} as never,
    new DgiiSchemaValidatorService(),
  );
  const registry = { forCountry: (country: string | null) => ((country ?? '').toUpperCase() === 'DO' ? adapter : null) };

  const register = (documentType: string) =>
    db.uow.within(organizationId, () => db.uow.transaction((manager) =>
      ranges.register(manager, {
        organizationId,
        countryCode: 'DO',
        documentType,
        startsAt: 1,
        endsAt: 100,
        validUntil: '2027-12-31',
        today: '2026-12-01',
      }),
    ));

  /** Where the range's cursor stands: what a number drawn and kept would move. */
  const cursorOf = async (documentType: string): Promise<string> => {
    const [row] = await db.admin.query(
      `SELECT "current_sequence"::text AS current FROM fiscal_document_ranges WHERE organization_id = $1 AND document_type = $2`,
      [organizationId, documentType],
    );
    return row.current;
  };

  /**
   * What `InvoicesService.issueWithin` does with an electronic type, in its order: the number
   * drawn, the invoice stored with it, its submission owed, and — the fix — the document checked as
   * the outbox will build it, before anything commits.
   */
  const issue = (documentType: string, line: Partial<InvoiceLineItem>, over: Partial<Invoice> = {}) =>
    db.uow.within(organizationId, () => db.uow.transaction(async (manager: EntityManager) => {
      const drawn = await ranges.drawNext(manager, { organizationId, countryCode: 'DO', documentType, today: '2026-12-18' });
      const fiscalNumber = `${documentType}${String(drawn.number).padStart(10, '0')}`;
      const subtotal = Number(line.lineSubtotal ?? 1000);
      const tax = Number(line.taxAmount ?? 0);
      const invoice = await manager.save(
        Invoice,
        manager.create(Invoice, {
          organizationId,
          customerId,
          customerName: 'Comprador QA SRL',
          customerTaxId: '101123451',
          customerTaxIdType: 'RNC',
          customerTaxIdCountry: 'DO',
          invoiceNumber: `QA-PRE-${documentType}-${drawn.number}`,
          type: InvoiceType.INVOICE,
          status: InvoiceStatus.PENDING,
          issueDate: '2026-12-18',
          dueDate: '2027-01-17',
          currencyCode: 'DOP',
          exchangeRate: 1,
          subtotal,
          tax,
          total: subtotal + tax,
          totalInBaseCurrency: subtotal + tax,
          balance: subtotal + tax,
          fiscalNumber,
          fiscalDocumentType: documentType,
          fiscalNumberExpiresAt: '2027-12-31',
          issuedAt: new Date('2026-12-18T14:00:00Z'),
          // «01 Ingresos por operaciones (no financieros)», as the invoice form declares it.
          fiscalAttributes: { tipoIngreso: '01' },
          ...over,
          lineItems: [
            manager.create(InvoiceLineItem, {
              organizationId,
              description: 'Servicio de consultoría',
              quantity: 1,
              price: subtotal,
              discountRate: 0,
              taxTreatment: TaxTreatment.EXEMPT,
              taxRate: 0,
              taxAmount: 0,
              taxableBase: subtotal,
              lineSubtotal: subtotal,
              isService: true,
              sortOrder: 0,
              ...line,
            }),
          ],
        } as Partial<Invoice>),
      );
      await submissions.registerPending(invoice, 'DO', manager);
      await submissions.assertIssuable(invoice, manager);
      return invoice;
    }));

  beforeAll(async () => {
    db = await openAppRoleHarness();
    const vault = new CertificateVaultService({ get: () => 'clave-de-pruebas-suficientemente-larga' } as unknown as ConfigService);
    const issued = new IssuedFiscalNumbersRegistry();
    new InvoiceIssuedFiscalNumbers(issued).onModuleInit();
    new PosIssuedFiscalNumbers(issued).onModuleInit();
    ranges = new FiscalRangeService(vault, issued);
    submissions = new FiscalSubmissionService(
      db.uow,
      registry as never,
      { t: (key: string) => key } as never,
      { isConfigured: async () => true } as never,
      new AuthorityConductService(db.uow),
      new SelfIssuedPurchaseRegistry(),
    );
    rejections = new FiscalRejectionService(db.uow, ranges);
  });

  beforeEach(async () => {
    // An RNC of its own, drawn for this run: a fixed one is shared with other suites (`UQ_organizations_tax_id_country`).
    ({ id: organizationId } = await createTestTaxpayer(db.admin, 'QA-Prevalidacion'));
    await db.admin.query(
      `UPDATE organizations SET legal_name = 'Emisor QA SRL', address = 'Av. Winston Churchill 1' WHERE id = $1`,
      [organizationId],
    );
    await db.admin.query(`INSERT INTO organization_settings (organization_id, base_currency) VALUES ($1, 'DOP')`, [organizationId]);
    [{ id: customerId }] = await db.admin.query(
      `INSERT INTO customers ("companyName", organization_id, "taxId", identity_document_type_code, identity_document_country)
       VALUES ('Comprador QA SRL', $1, '101123451', 'RNC', 'DO') RETURNING id`,
      [organizationId],
    );
  });

  afterEach(async () => {
    await purgeFiscalRecords(db.admin, [
      [`DELETE FROM fiscal_reusable_numbers WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM fiscal_submission_rejections WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM fiscal_submissions WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM invoices WHERE organization_id = $1`, [organizationId]],
    ]);
    await deleteTestOrganizations(db.admin, organizationId);
  });

  afterAll(async () => {
    await db?.close();
  });

  it('an E44 that charges ITBIS is refused with its reason, and spends no number', () =>
    db.asTenant(organizationId, async () => {
      await register('E44');
      const before = await cursorOf('E44');

      const refused = await issue('E44', { taxTreatment: TaxTreatment.TAXED, taxRate: 0.18, taxAmount: 180 }).catch((error: unknown) => error);

      expect(refused).toMatchObject({
        messageKey: DOCUMENT_REFUSED_BEFORE_ISSUE,
        params: expect.objectContaining({
          type: 'E44',
          authority: 'DGII',
          issues: expect.arrayContaining([
            expect.objectContaining({ messageKey: 'einvoicing.do.document_type_cannot_carry_itbis' }),
          ]),
        }),
      });
      expect((refused as { getStatus(): number }).getStatus()).toBe(422);
      // Rolled back whole: the number is still the range's, and nothing of the document is left.
      expect(await cursorOf('E44')).toBe(before);
      expect(await db.admin.query(`SELECT 1 FROM invoices WHERE organization_id = $1`, [organizationId])).toHaveLength(0);
      expect(await db.admin.query(`SELECT 1 FROM fiscal_submissions WHERE organization_id = $1`, [organizationId])).toHaveLength(0);
    }));

  it('the same E44, exempt as its type is, is issued and numbered', () =>
    db.asTenant(organizationId, async () => {
      await register('E44');
      const before = await cursorOf('E44');

      const invoice = await issue('E44', {});

      expect(invoice.fiscalNumber).toBe('E440000000001');
      expect(await cursorOf('E44')).not.toBe(before);
      const [submission] = await db.admin.query(`SELECT status FROM fiscal_submissions WHERE invoice_id = $1`, [invoice.id]);
      expect(submission.status).toBe(FiscalSubmissionStatus.PENDING);
    }));

  /** A document numbered before the check existed, with ITBIS on an E44: what the QA left behind. */
  const numberedBeforeTheFix = () =>
    db.uow.within(organizationId, () => db.uow.transaction(async (manager) => {
      const drawn = await ranges.drawNext(manager, { organizationId, countryCode: 'DO', documentType: 'E44', today: '2026-12-18' });
      const saved = await manager.save(
        Invoice,
        manager.create(Invoice, {
          organizationId, customerId, customerName: 'Comprador QA SRL', customerTaxId: '101123451',
          customerTaxIdType: 'RNC', customerTaxIdCountry: 'DO',
          invoiceNumber: `QA-OLD-${drawn.number}`, type: InvoiceType.INVOICE, status: InvoiceStatus.PENDING,
          issueDate: '2026-12-18', dueDate: '2027-01-17', currencyCode: 'DOP', exchangeRate: 1,
          subtotal: 1000, tax: 180, total: 1180, totalInBaseCurrency: 1180, balance: 1180,
          fiscalNumber: `E44${String(drawn.number).padStart(10, '0')}`, fiscalDocumentType: 'E44', fiscalNumberExpiresAt: '2027-12-31',
          issuedAt: new Date('2026-12-18T14:00:00Z'), fiscalAttributes: { tipoIngreso: '01' },
          lineItems: [
            manager.create(InvoiceLineItem, {
              organizationId, description: 'Servicio', quantity: 1, price: 1000, discountRate: 0,
              taxTreatment: TaxTreatment.TAXED, taxRate: 0.18, taxAmount: 180, taxableBase: 1000, lineSubtotal: 1000,
              isService: true, sortOrder: 0,
            }),
          ],
        } as Partial<Invoice>),
      );
      await submissions.registerPending(saved, 'DO', manager);
      return saved;
    }));

  it('a refused document already numbered — as before the fix — stops for review at once, its reasons kept', () =>
    db.asTenant(organizationId, async () => {
      // The six e-NCF of the QA were numbered before this check existed: the outbox still meets them.
      await register('E44');
      const invoice = await numberedBeforeTheFix();

      await submissions.process(invoice.id, organizationId);

      const submission = await db.admin.manager.findOneOrFail(FiscalSubmission, { where: { invoiceId: invoice.id, organizationId } });
      expect(submission).toMatchObject({
        status: FiscalSubmissionStatus.ERROR,
        lastError: DOCUMENT_REFUSED,
        nextAttemptAt: null,
        trackingId: null,
        sentAt: null,
      });
      // Handed to a person now, not after the retries run out: no retry can change the document.
      expect(submission.reviewRequiredAt).toBeInstanceOf(Date);
      expect(submission.refusal?.issues).toEqual(
        expect.arrayContaining([expect.objectContaining({ messageKey: 'einvoicing.do.document_type_cannot_carry_itbis' })]),
      );
      // Its reasons are structured, not appended as if the authority had said them.
      expect(submission.messages ?? []).toEqual([]);
      // Nothing left: the document can be corrected and resent, or withdrawn, under its number.
      expect(await unreceivedCauseOf(db.admin.manager, submission)).toBe(UnreceivedCause.NEVER_DELIVERED);
      expect(await unreceivedCauseOf(db.admin.manager, { id: submission.id, organizationId })).toBe(UnreceivedCause.NEVER_DELIVERED);
    }));

  it('withdrawn, its submission is closed for good and its number goes to the next document', () =>
    db.asTenant(organizationId, async () => {
      await register('E44');
      const invoice = await numberedBeforeTheFix();
      await submissions.process(invoice.id, organizationId);

      await db.uow.transaction(async (manager) => {
        const locked = await rejections.lockUnreceived(manager, organizationId, { invoiceId: invoice.id });
        expect(locked.cause).toBe(UnreceivedCause.NEVER_DELIVERED);
        const archived = await rejections.archive(manager, locked.submission, locked.cause);
        expect(rejections.mayReuseNumber(locked.submission, locked.cause, '2027-12-31', '2026-12-18')).toBe(true);
        await rejections.annul(manager, locked, archived, {
          actorUserId: null,
          organizationId,
          reason: 'ITBIS en un E44',
          release: { countryCode: 'DO', documentType: 'E44', series: '', sequence: 1, fiscalNumber: 'E440000000001', validUntil: '2027-12-31' },
        });
      });

      const [submission] = await db.admin.query(`SELECT status, review_required_at FROM fiscal_submissions WHERE invoice_id = $1`, [invoice.id]);
      expect(submission).toEqual({ status: FiscalSubmissionStatus.WITHDRAWN, review_required_at: null });
      const [archive] = await db.admin.query(`SELECT cause, resolution, refusal FROM fiscal_submission_rejections WHERE submission_id IN (SELECT id FROM fiscal_submissions WHERE invoice_id = $1)`, [invoice.id]);
      expect(archive).toMatchObject({ cause: UnreceivedCause.NEVER_DELIVERED, resolution: 'ANNULLED', refusal: expect.objectContaining({ issues: expect.any(Array) }) });
      // Withdrawn is final: there is nothing left to withdraw or reissue.
      await expect(db.uow.transaction((manager) => rejections.lockUnreceived(manager, organizationId, { invoiceId: invoice.id }))).rejects.toMatchObject({
        messageKey: 'einvoicing.rejection.not_rejected',
      });

      // The number was never the DGII's: the corrected document carries it, and the range has no gap.
      await db.admin.query(`UPDATE invoices SET cancellation_mode = 'WITHDRAWN', status = 'Void' WHERE id = $1`, [invoice.id]);
      const corrected = await issue('E44', {});
      expect(corrected.fiscalNumber).toBe('E440000000001');
    }));
});
