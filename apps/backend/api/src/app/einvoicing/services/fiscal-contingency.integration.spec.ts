import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { createTestOrganization, describeWithDb, newId, openTestDataSource, purgeFiscalRecords } from '../../common/database/testing/integration-db';
import { CertificateVaultService } from './certificate-vault.service';
import { FiscalRangeService } from './fiscal-range.service';
import { FiscalSubmissionService } from './fiscal-submission.service';
import { AuthorityConductService } from './authority-conduct.service';
import { FiscalContingencyService } from './fiscal-contingency.service';
import { FiscalContingencyScope } from '../entities/fiscal-contingency.entity';
import { FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import { FiscalRegimeAdapter, FiscalRegimeContext } from '../regimes/fiscal-regime.types';
import { IssuedFiscalNumbersRegistry } from '../../contracts/fiscal-records/issued-fiscal-numbers.registry';
import { InvoiceIssuedFiscalNumbers } from '../../invoices/issued-fiscal-numbers.source';
import { PosIssuedFiscalNumbers } from '../../pos/issued-fiscal-numbers.source';
import { SelfIssuedPurchaseRegistry } from '../../contracts/fiscal-records/self-issued-purchase.contract';

/**
 * Declared contingency, against PostgreSQL (Decreto 587-24, arts. 40.2, 41 and 42; DGII,
 * «Instructivo de Contingencia de Facturación Electrónica»; Informe Técnico e-CF, §19).
 *
 * The DGII's exchange itself is an adapter that records what it is asked to send: what is tested is
 * what the product decides — when a pre-printed number may be drawn, and which e-CF replaces it,
 * citing what, numbered from where.
 */
describeWithDb('declared contingency of electronic invoicing (DO)', () => {
  jest.setTimeout(120_000);
  const DAY = 24 * 60 * 60 * 1000;

  let ds: DataSource;
  let ranges: FiscalRangeService;
  let contingencies: FiscalContingencyService;
  let organizationId: string;
  let customerId: string;
  let built: FiscalRegimeContext[];

  const adapter: FiscalRegimeAdapter = {
    countryCode: 'DO',
    regime: 'DGII e-CF',
    build: async (context) => {
      built.push(context);
      return { payload: '<ECF/>', contentType: 'application/xml', documentKey: 'ABC123' };
    },
    loadCertificate: async () => ({ privateKeyPem: 'k', certificatePem: 'c' }),
    seal: (document) => document,
    transmit: async () => ({ status: 'ACCEPTED', trackingId: 'TRACK-R', messages: [] }),
    checkStatus: async () => ({ status: 'ACCEPTED', messages: [] }),
  };
  const registry = { forCountry: (country: string | null) => ((country ?? '').toUpperCase() === 'DO' ? adapter : null) };

  const register = (documentType: string, startsAt = 1, endsAt = 500) =>
    ds.transaction((manager) =>
      ranges.register(manager, {
        organizationId,
        countryCode: 'DO',
        documentType,
        startsAt,
        endsAt,
        validUntil: '2027-12-31',
        today: '2026-12-01',
      }),
    );

  /** A pre-printed invoice, issued at a given moment. */
  const paperInvoice = async (fiscalNumber: string, issuedAt: Date, branchId: string | null = null) => {
    const id = await newId(ds);
    await ds.query(
      `INSERT INTO invoices (id, organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate", subtotal, tax, total,
                             total_in_base_currency, version, customer_id, status, fiscal_number, fiscal_document_type, issued_at, branch_id, currency_code)
       VALUES ($1, $2, $3, 'Cliente QA', $4, $4, 1000, 180, 1180, 1180, 1, $5, 'Pending', $6, $7, $8, $9, 'DOP')`,
      [id, organizationId, `QA-CONT-${id.slice(0, 8)}`, issuedAt.toISOString().slice(0, 10), customerId, fiscalNumber, fiscalNumber.slice(0, 3), issuedAt, branchId],
    );
    return id;
  };

  beforeAll(async () => {
    ds = await openTestDataSource();
    const vault = new CertificateVaultService({ get: () => 'clave-de-pruebas-suficientemente-larga' } as unknown as ConfigService);
    const issued = new IssuedFiscalNumbersRegistry();
    new InvoiceIssuedFiscalNumbers(issued).onModuleInit();
    new PosIssuedFiscalNumbers(issued).onModuleInit();
    ranges = new FiscalRangeService(vault, issued);
    const submissions = new FiscalSubmissionService(
      ds,
      registry as never,
      { t: (key: string) => key } as never,
      { isConfigured: async () => true } as never,
      new AuthorityConductService(ds),
      new SelfIssuedPurchaseRegistry(),
    );
    contingencies = new FiscalContingencyService(ds, ranges, submissions, registry as never);
  });

  beforeEach(async () => {
    built = [];
    organizationId = await createTestOrganization(ds, 'QA-Contingencia');
    await ds.query(`UPDATE organizations SET country = 'DO', tax_id = '131234569' WHERE id = $1`, [organizationId]);
    [{ id: customerId }] = await ds.query(
      `INSERT INTO customers ("companyName", organization_id, "taxId") VALUES ('Cliente QA', $1, '101123451') RETURNING id`,
      [organizationId],
    );
  });

  afterEach(async () => {
    await purgeFiscalRecords(ds, [
      [`DELETE FROM fiscal_submissions WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM invoices WHERE organization_id = $1`, [organizationId]],
    ]);
    await ds.query(`DELETE FROM organizations WHERE id = $1`, [organizationId]);
  });

  afterAll(async () => {
    await ds?.destroy();
  });

  describe('pre-printed documents (art. 40.2, art. 42)', () => {
    it('a company that does not issue electronically is not this rule’s subject', async () => {
      await register('B01');
      await expect(contingencies.assertPaperAllowed(organizationId, 'B01', null)).resolves.toBeUndefined();
      expect(await contingencies.paperIssuing(organizationId, null)).toEqual({ declarationRequired: false, covered: true, coveredUntil: null });
    });

    it('an electronic issuer draws a serie B only under a declared contingency, and an e-CF always', async () => {
      await register('B01');
      await register('E31');
      await expect(contingencies.assertPaperAllowed(organizationId, 'B01', null)).rejects.toMatchObject({
        messageKey: 'einvoicing.paper_document_requires_contingency',
        params: expect.objectContaining({ type: 'B01', electronic: 'E31', authority: 'DGII' }),
      });
      await expect(contingencies.assertPaperAllowed(organizationId, 'E31', null)).resolves.toBeUndefined();

      const declared = await contingencies.declare(organizationId, null, { scope: FiscalContingencyScope.TOTAL, reason: 'Falla del sistema de facturación' });
      await expect(contingencies.assertPaperAllowed(organizationId, 'B01', null)).resolves.toBeUndefined();
      // Until when it covers: what a till cut off from the server prints against (H-05).
      expect(await contingencies.paperIssuing(organizationId, null)).toEqual({
        declarationRequired: true,
        covered: true,
        coveredUntil: new Date(declared.startedAt.getTime() + 15 * DAY),
      });
    });

    it('reads through the caller’s transaction, never on a second connection of the pool', async () => {
      // A till sale holds a connection and the shift's lock while it asks this. On a second pooled
      // connection, a burst of sales as large as the pool waited forever (load probe, 2026-12-14).
      await register('B01');
      await register('E31');
      await contingencies.declare(organizationId, null, { scope: FiscalContingencyScope.TOTAL, reason: 'Falla del sistema de facturación' });
      // Any read outside the transaction fails the test: the service's own pool is taken away.
      const isolated = new FiscalContingencyService(
        new Proxy(ds, {
          get: (target, property) => {
            if (property === 'manager') throw new Error('read outside the caller’s transaction');
            return Reflect.get(target, property);
          },
        }),
        ranges,
        {} as never,
        registry as never,
      );
      await ds.transaction(async (manager) => {
        await expect(isolated.paperIssuing(organizationId, null, undefined, manager)).resolves.toMatchObject({ declarationRequired: true, covered: true });
        await expect(isolated.assertPaperAllowed(organizationId, 'B01', null, undefined, manager)).resolves.toBeUndefined();
      });
    });

    it('no longer covers anything past its fifteen calendar days', async () => {
      await register('E31');
      const declared = await contingencies.declare(organizationId, null, { scope: FiscalContingencyScope.TOTAL, reason: 'Caída del ERP' });
      expect(declared.expiresAt.getTime() - declared.startedAt.getTime()).toBe(15 * DAY);
      await ds.query(`UPDATE fiscal_contingencies SET started_at = now() - interval '16 days' WHERE id = $1`, [declared.id]);
      await expect(contingencies.assertPaperAllowed(organizationId, 'B02', null)).rejects.toMatchObject({
        messageKey: 'einvoicing.contingency_term_exceeded',
        params: expect.objectContaining({ days: 15, electronic: 'E32' }),
      });
      const [listed] = await contingencies.list(organizationId);
      expect(listed.exceeded).toBe(true);
    });

    it('a partial contingency covers the branches it names, and only those', async () => {
      await register('E31');
      const [{ id: affected }] = await ds.query(
        `INSERT INTO branches (organization_id, code, name) VALUES ($1, 'SUC-1', 'Sucursal Norte') RETURNING id`,
        [organizationId],
      );
      const [{ id: other }] = await ds.query(
        `INSERT INTO branches (organization_id, code, name) VALUES ($1, 'SUC-2', 'Sucursal Sur') RETURNING id`,
        [organizationId],
      );
      await contingencies.declare(organizationId, null, {
        scope: FiscalContingencyScope.PARTIAL,
        branchIds: [affected],
        reason: 'Sin energía en la sucursal Norte',
      });
      await expect(contingencies.assertPaperAllowed(organizationId, 'B01', affected)).resolves.toBeUndefined();
      await expect(contingencies.assertPaperAllowed(organizationId, 'B01', other)).rejects.toMatchObject({
        messageKey: 'einvoicing.paper_document_requires_contingency',
      });
      await expect(contingencies.assertPaperAllowed(organizationId, 'B01', null)).rejects.toMatchObject({
        messageKey: 'einvoicing.paper_document_requires_contingency',
      });
    });
  });

  describe('declaring and ending', () => {
    it('refuses what the authority would not accept, and one open at a time', async () => {
      await expect(
        contingencies.declare(organizationId, null, { scope: FiscalContingencyScope.PARTIAL, reason: 'Falla' }),
      ).rejects.toMatchObject({ messageKey: 'einvoicing.contingency_partial_needs_branches' });
      await expect(
        contingencies.declare(organizationId, null, { scope: FiscalContingencyScope.TOTAL, branchIds: [await newId(ds)], reason: 'Falla' }),
      ).rejects.toMatchObject({ messageKey: 'einvoicing.contingency_total_names_no_branches' });
      await expect(
        contingencies.declare(organizationId, null, { scope: FiscalContingencyScope.PARTIAL, branchIds: [await newId(ds)], reason: 'Falla' }),
      ).rejects.toMatchObject({ messageKey: 'einvoicing.contingency_branch_not_found' });
      await expect(
        contingencies.declare(organizationId, null, { scope: FiscalContingencyScope.TOTAL, reason: '   ' }),
      ).rejects.toMatchObject({ messageKey: 'einvoicing.contingency_reason_required' });
      await expect(
        contingencies.declare(organizationId, null, {
          scope: FiscalContingencyScope.TOTAL,
          reason: 'Falla',
          startedAt: new Date(Date.now() + DAY),
        }),
      ).rejects.toMatchObject({ messageKey: 'einvoicing.contingency_start_in_future' });
      await expect(
        contingencies.declare(organizationId, null, {
          scope: FiscalContingencyScope.TOTAL,
          reason: 'Falla',
          startedAt: new Date(Date.now() - 16 * DAY),
        }),
      ).rejects.toMatchObject({ messageKey: 'einvoicing.contingency_start_beyond_term' });

      const first = await contingencies.declare(organizationId, null, {
        scope: FiscalContingencyScope.TOTAL,
        reason: 'Falla del proveedor de firma',
        authorityReference: 'OFV-2026-0001',
      });
      await expect(
        contingencies.declare(organizationId, null, { scope: FiscalContingencyScope.TOTAL, reason: 'Otra' }),
      ).rejects.toMatchObject({ messageKey: 'einvoicing.contingency_already_open' });

      const ended = await contingencies.end(organizationId, first.id, null, { note: 'Restablecida la firma' });
      expect(ended.endedAt).not.toBeNull();
      expect(ended.replacementDeadline?.getTime()).toBe((ended.endedAt as Date).getTime() + 30 * DAY);
      await expect(contingencies.end(organizationId, first.id, null, {})).rejects.toMatchObject({
        messageKey: 'einvoicing.contingency_already_ended',
      });
    });

    it('the database itself keeps one open per company', async () => {
      const insert = () =>
        ds.query(
          `INSERT INTO fiscal_contingencies (organization_id, country_code, scope, reason, started_at) VALUES ($1, 'DO', 'TOTAL', 'x', now())`,
          [organizationId],
        );
      await insert();
      await expect(insert()).rejects.toMatchObject({ code: '23505' });
    });
  });

  describe('replacement (art. 41)', () => {
    it('replaces each serie B issued under it with the equivalent e-CF, citing it with code 4, once', async () => {
      await register('E31');
      const declared = await contingencies.declare(organizationId, null, {
        scope: FiscalContingencyScope.TOTAL,
        reason: 'Falla del sistema de facturación',
        startedAt: new Date(Date.now() - 2 * DAY),
      });
      const issuedAt = new Date(Date.now() - DAY);
      const inside = await paperInvoice('B0100000042', issuedAt);
      const before = await paperInvoice('B0100000041', new Date(Date.now() - 3 * DAY));

      await expect(contingencies.replace(organizationId, { invoiceId: inside })).rejects.toMatchObject({
        messageKey: 'einvoicing.replacement_contingency_still_open',
      });
      await contingencies.end(organizationId, declared.id, null, {});

      const due = await contingencies.pendingReplacements(organizationId);
      expect(due).toEqual([
        expect.objectContaining({ invoiceId: inside, fiscalNumber: 'B0100000042', documentType: 'B01', electronicType: 'E31', overdue: false }),
      ]);

      const submission = await contingencies.replace(organizationId, { invoiceId: inside });
      expect(submission).toMatchObject({
        status: FiscalSubmissionStatus.ACCEPTED,
        fiscalNumber: 'E310000000001',
        documentType: 'E31',
        replacesFiscalNumber: 'B0100000042',
        contingencyId: declared.id,
      });
      // The regime built the REPLACING document, citing the paper one with code 4.
      expect(built).toHaveLength(1);
      expect(built[0].invoice.fiscalNumber).toBe('E310000000001');
      expect(built[0].invoice.fiscalDocumentType).toBe('E31');
      expect(built[0].replaces).toEqual({ fiscalNumber: 'B0100000042', issuedOn: issuedAt.toISOString().slice(0, 10), referenceCode: '4' });
      // The buyer's document is still the paper one.
      const [invoice] = await ds.query(`SELECT fiscal_number FROM invoices WHERE id = $1`, [inside]);
      expect(invoice.fiscal_number).toBe('B0100000042');

      await expect(contingencies.replace(organizationId, { invoiceId: inside })).rejects.toMatchObject({
        messageKey: 'einvoicing.replacement_already_issued',
      });
      await expect(contingencies.replace(organizationId, { invoiceId: before })).rejects.toMatchObject({
        messageKey: 'einvoicing.replacement_outside_contingency',
      });
      expect(await contingencies.pendingReplacements(organizationId)).toEqual([]);
      const [listed] = await contingencies.list(organizationId);
      expect(listed).toMatchObject({ documents: 1, replaced: 1 });
    });

    it('replaces them all at once, and says which could not be', async () => {
      await register('E31', 1, 1);
      const declared = await contingencies.declare(organizationId, null, {
        scope: FiscalContingencyScope.TOTAL,
        reason: 'Falla',
        startedAt: new Date(Date.now() - 2 * DAY),
      });
      await paperInvoice('B0100000050', new Date(Date.now() - DAY));
      await paperInvoice('B0100000051', new Date(Date.now() - DAY + 60_000));
      await contingencies.end(organizationId, declared.id, null, {});

      // The E31 range holds one number: the second replacement is refused, and reported.
      const result = await contingencies.replaceAll(organizationId, declared.id);
      expect(result.replaced).toEqual([expect.objectContaining({ number: 'B0100000050', replacement: 'E310000000001' })]);
      expect(result.failed).toEqual([{ number: 'B0100000051', reason: 'einvoicing.authorized_range_type_type_exhausted_range' }]);
      // Nothing was spent on the refused one.
      expect(await contingencies.pendingReplacements(organizationId)).toEqual([
        expect.objectContaining({ fiscalNumber: 'B0100000051' }),
      ]);
    });
  });
});
