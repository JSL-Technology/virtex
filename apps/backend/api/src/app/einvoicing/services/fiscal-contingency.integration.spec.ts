import { ConfigService } from '@nestjs/config';
import {
  AppRoleHarness,
  deleteTestOrganizations,
  describeWithDb,
  newId,
  openAppRoleHarness,
  purgeFiscalRecords,
} from '../../common/database/testing/integration-db';
import { createTestTaxpayer } from '../../common/database/testing/test-taxpayer';
import { CertificateVaultService } from './certificate-vault.service';
import { FiscalRangeService } from './fiscal-range.service';
import { FiscalSubmissionService } from './fiscal-submission.service';
import { AuthorityConductService } from './authority-conduct.service';
import { AuthorityStatusService } from './authority-status.service';
import { ContingencyReplacementsService } from './contingency-replacements.service';
import { FiscalContingencyService } from './fiscal-contingency.service';
import { FiscalRejectionService } from './fiscal-rejection.service';
import { FiscalContingencyScope } from '../entities/fiscal-contingency.entity';
import { FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import { FiscalDocumentRefusedError, FiscalRegimeAdapter, FiscalRegimeContext, FiscalTransmissionResult } from '../regimes/fiscal-regime.types';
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

  let db: AppRoleHarness;
  let ranges: FiscalRangeService;
  let contingencies: FiscalContingencyService;
  let replacements: ContingencyReplacementsService;
  let authority: AuthorityStatusService;
  let organizationId: string;
  let customerId: string;
  let built: FiscalRegimeContext[];
  /** What the DGII answers to what it is sent, and what its rules refuse before that. */
  let verdict: FiscalTransmissionResult;
  let refused: (context: FiscalRegimeContext) => boolean;
  let ready: () => Promise<void>;

  const adapter: FiscalRegimeAdapter = {
    countryCode: 'DO',
    regime: 'DGII e-CF',
    build: async (context) => {
      built.push(context);
      return { payload: '<ECF/>', contentType: 'application/xml', documentKey: 'ABC123' };
    },
    loadCertificate: async () => ({ privateKeyPem: 'k', certificatePem: 'c' }),
    seal: (document) => document,
    assertIssuable: async (context) => {
      if (refused(context)) throw new FiscalDocumentRefusedError([{ field: 'RNCComprador', messageKey: 'einvoicing.do.buyer_tax_id_invalid', params: {} }]);
    },
    transmit: async () => verdict,
    checkStatus: async () => ({ status: 'ACCEPTED', messages: [] }),
  };
  const registry = { forCountry: (country: string | null) => ((country ?? '').toUpperCase() === 'DO' ? adapter : null) };

  const register = (documentType: string, startsAt = 1, endsAt = 500) =>
    db.uow.within(organizationId, () => db.uow.transaction((manager) =>
      ranges.register(manager, {
        organizationId,
        countryCode: 'DO',
        documentType,
        startsAt,
        endsAt,
        validUntil: '2027-12-31',
        today: '2026-12-01',
      }),
    ));

  /** A pre-printed invoice, issued at a given moment. */
  const paperInvoice = async (fiscalNumber: string, issuedAt: Date, branchId: string | null = null) => {
    const id = await newId(db.admin);
    await db.admin.query(
      `INSERT INTO invoices (id, organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate", subtotal, tax, total,
                             total_in_base_currency, version, customer_id, status, fiscal_number, fiscal_document_type, issued_at, branch_id, currency_code)
       VALUES ($1, $2, $3, 'Cliente QA', $4, $4, 1000, 180, 1180, 1180, 1, $5, 'Pending', $6, $7, $8, $9, 'DOP')`,
      [id, organizationId, `QA-CONT-${id.slice(0, 8)}`, issuedAt.toISOString().slice(0, 10), customerId, fiscalNumber, fiscalNumber.slice(0, 3), issuedAt, branchId],
    );
    return id;
  };

  /** A pre-printed till sale, at a given moment; and the credit note of what was returned of one. */
  const paperSale = async (fiscalNumber: string, soldAt: Date, status: 'PAID' | 'CANCELLED' = 'PAID') => {
    const [row] = await db.admin.query(
      `INSERT INTO pos_sales (organization_id, "terminalId", items, subtotal, tax, total, "createdAt", status, fiscal_number, fiscal_document_type)
       VALUES ($1, 'CAJA-1', '[]', 100, 18, 118, $2, $3, $4, $5) RETURNING id`,
      [organizationId, soldAt, status, fiscalNumber, fiscalNumber.slice(0, 3)],
    );
    return row.id as string;
  };
  const paperReturn = async (posSaleId: string, fiscalNumber: string, returnedAt: Date) => {
    const [shift] = await db.admin.query(`INSERT INTO pos_shifts (organization_id, "terminalId", "userId") VALUES ($1, 'CAJA-1', $2) RETURNING id`, [
      organizationId,
      await newId(db.admin),
    ]);
    const [row] = await db.admin.query(
      `INSERT INTO pos_sale_returns (organization_id, pos_sale_id, shift_id, terminal_id, reason, refund_method, full_return, returned_by, items, subtotal, tax, total,
                                     created_at, fiscal_number, fiscal_document_type)
       VALUES ($1, $2, $3, 'CAJA-1', 'Defecto', 'cash', true, $4, '[{"quantity": 1}]', 100, 18, 118, $5, $6, $7) RETURNING id`,
      [organizationId, posSaleId, shift.id, await newId(db.admin), returnedAt, fiscalNumber, fiscalNumber.slice(0, 3)],
    );
    return row.id as string;
  };
  /** A contingency declared two days ago and ended just now. */
  const endedContingency = async () => {
    const declared = await contingencies.declare(organizationId, null, {
      scope: FiscalContingencyScope.TOTAL,
      reason: 'Falla del sistema de facturación',
      startedAt: new Date(Date.now() - 2 * DAY),
    });
    return declared.id;
  };
  const yesterday = (plusMs = 0) => new Date(Date.now() - DAY + plusMs);
  const cursorOf = async (documentType: string) =>
    Number((await db.admin.query(`SELECT current_sequence FROM fiscal_document_ranges WHERE organization_id = $1 AND document_type = $2`, [organizationId, documentType]))[0].current_sequence);
  /** The submission's status, once the transmission that follows the answer has settled it. */
  const settledAs = async (fiscalNumber: string, status: string) => {
    for (let i = 0; i < 60; i++) {
      const [row] = await db.admin.query(`SELECT status FROM fiscal_submissions WHERE organization_id = $1 AND fiscal_number = $2`, [organizationId, fiscalNumber]);
      if (row?.status === status) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`${fiscalNumber} did not settle as ${status}`);
  };

  beforeAll(async () => {
    db = await openAppRoleHarness();
    const vault = new CertificateVaultService({ get: () => 'clave-de-pruebas-suficientemente-larga' } as unknown as ConfigService);
    const issued = new IssuedFiscalNumbersRegistry();
    new InvoiceIssuedFiscalNumbers(issued).onModuleInit();
    new PosIssuedFiscalNumbers(issued).onModuleInit();
    ranges = new FiscalRangeService(vault, issued);
    const purchases = new SelfIssuedPurchaseRegistry();
    const submissions = new FiscalSubmissionService(
      db.uow,
      registry as never,
      { t: (key: string) => key } as never,
      { isConfigured: async () => true } as never,
      new AuthorityConductService(db.uow),
      purchases,
    );
    contingencies = new FiscalContingencyService(db.uow);
    replacements = new ContingencyReplacementsService(
      db.uow,
      ranges,
      submissions,
      registry as never,
      new FiscalRejectionService(db.uow, ranges),
      { assertReadyToSign: () => ready() } as never,
      purchases,
    );
    authority = new AuthorityStatusService(db.uow, submissions);
  });

  beforeEach(async () => {
    built = [];
    verdict = { status: 'ACCEPTED', trackingId: 'TRACK-R', messages: [] };
    refused = () => false;
    ready = async () => undefined;
    // An RNC of its own, drawn for this run: a fixed one is shared with other suites (`UQ_organizations_tax_id_country`).
    ({ id: organizationId } = await createTestTaxpayer(db.admin, 'QA-Contingencia'));
    await db.admin.query(`INSERT INTO organization_settings (organization_id, base_currency) VALUES ($1, 'DOP')`, [organizationId]);
    [{ id: customerId }] = await db.admin.query(
      `INSERT INTO customers ("companyName", organization_id, "taxId", identity_document_type_code, identity_document_country)
       VALUES ('Cliente QA', $1, '101123451', 'RNC', 'DO') RETURNING id`,
      [organizationId],
    );
  });

  afterEach(async () => {
    await purgeFiscalRecords(db.admin, [
      [`DELETE FROM fiscal_reusable_numbers WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM fiscal_submission_rejections WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM fiscal_submissions WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM invoices WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM pos_sale_returns WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM pos_sales WHERE organization_id = $1`, [organizationId]],
    ]);
    await deleteTestOrganizations(db.admin, organizationId);
  });

  afterAll(async () => {
    await db?.close();
  });

  describe('pre-printed documents (art. 40.2, art. 42)', () => {
    it('a company that does not issue electronically is not this rule’s subject', () =>
      db.asTenant(organizationId, async () => {
        await register('B01');
        await expect(contingencies.assertPaperAllowed(organizationId, 'B01', null)).resolves.toBeUndefined();
        expect(await contingencies.paperIssuing(organizationId, null)).toEqual({ declarationRequired: false, covered: true, coveredUntil: null, termDays: null });
      }));

    it('an electronic issuer draws a serie B only under a declared contingency, and an e-CF always', () =>
      db.asTenant(organizationId, async () => {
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
          termDays: 15,
        });
      }));

    it('reads through the caller’s transaction, never on a second connection of the pool', () =>
      db.asTenant(organizationId, async () => {
        // A till sale holds a connection and the shift's lock while it asks this. On a second pooled
        // connection, a burst of sales as large as the pool waited forever (load probe, 2026-12-14).
        await register('B01');
        await register('E31');
        await contingencies.declare(organizationId, null, { scope: FiscalContingencyScope.TOTAL, reason: 'Falla del sistema de facturación' });
        // Any read outside the transaction fails the test: the service's own pool is taken away.
        const isolated = new FiscalContingencyService(
          new Proxy(db.uow, {
            get: (target, property) => {
              if (property === 'manager') throw new Error('read outside the caller’s transaction');
              return Reflect.get(target, property);
            },
          }),
        );
        await db.uow.transaction(async (manager) => {
          await expect(isolated.paperIssuing(organizationId, null, undefined, manager)).resolves.toMatchObject({ declarationRequired: true, covered: true });
          await expect(isolated.assertPaperAllowed(organizationId, 'B01', null, undefined, manager)).resolves.toBeUndefined();
        });
      }));

    it('no longer covers anything past its fifteen calendar days', () =>
      db.asTenant(organizationId, async () => {
        await register('E31');
        const declared = await contingencies.declare(organizationId, null, { scope: FiscalContingencyScope.TOTAL, reason: 'Caída del ERP' });
        expect(declared.expiresAt.getTime() - declared.startedAt.getTime()).toBe(15 * DAY);
        await db.admin.query(`UPDATE fiscal_contingencies SET started_at = now() - interval '16 days' WHERE id = $1`, [declared.id]);
        await expect(contingencies.assertPaperAllowed(organizationId, 'B02', null)).rejects.toMatchObject({
          messageKey: 'einvoicing.contingency_term_exceeded',
          params: expect.objectContaining({ days: 15, electronic: 'E32' }),
        });
        const [listed] = (await contingencies.overview(organizationId)).contingencies;
        expect(listed.exceeded).toBe(true);
      }));

    it('covers what was issued while it stood, also once it has ended: a till may hand it over days later', () =>
      db.asTenant(organizationId, async () => {
        await register('E32');
        const id = await endedContingency();
        const soldOffline = yesterday();
        await contingencies.end(organizationId, id, null, {});
        // The till was cut off from the server too, and syncs now: the ticket was printed under it.
        await expect(contingencies.assertPaperAllowed(organizationId, 'B02', null, soldOffline)).resolves.toBeUndefined();
        // Nothing issued now is, nor before it began.
        for (const at of [new Date(Date.now() + 1000), new Date(Date.now() - 3 * DAY)]) {
          await expect(contingencies.assertPaperAllowed(organizationId, 'B02', null, at)).rejects.toMatchObject({
            messageKey: 'einvoicing.paper_document_requires_contingency',
          });
        }
      }));

    it('a partial contingency covers the branches it names, and only those', () =>
      db.asTenant(organizationId, async () => {
        await register('E31');
        const [{ id: affected }] = await db.admin.query(
          `INSERT INTO branches (organization_id, code, name) VALUES ($1, 'SUC-1', 'Sucursal Norte') RETURNING id`,
          [organizationId],
        );
        const [{ id: other }] = await db.admin.query(
          `INSERT INTO branches (organization_id, code, name) VALUES ($1, 'SUC-2', 'Sucursal Sur') RETURNING id`,
          [organizationId],
        );
        await contingencies.declare(organizationId, null, {
          scope: FiscalContingencyScope.PARTIAL,
          branchIds: [affected],
          reason: 'Sin energía en la sucursal Norte',
        });
        // The screen names them, one closed since included; only the open ones are offered.
        await db.admin.query(`UPDATE branches SET is_active = false WHERE id = $1`, [affected]);
        const overview = await contingencies.overview(organizationId);
        expect(overview.contingencies[0].branches).toEqual([{ id: affected, code: 'SUC-1', name: 'Sucursal Norte' }]);
        expect(overview.regime?.branches).toEqual([{ id: other, code: 'SUC-2', name: 'Sucursal Sur' }]);
        await expect(contingencies.assertPaperAllowed(organizationId, 'B01', affected)).resolves.toBeUndefined();
        await expect(contingencies.assertPaperAllowed(organizationId, 'B01', other)).rejects.toMatchObject({
          messageKey: 'einvoicing.paper_document_requires_contingency',
        });
        await expect(contingencies.assertPaperAllowed(organizationId, 'B01', null)).rejects.toMatchObject({
          messageKey: 'einvoicing.paper_document_requires_contingency',
        });
      }));
  });

  describe('declaring and ending', () => {
    it('says what the market allows, and whether the company is one that needs to declare', () =>
      db.asTenant(organizationId, async () => {
        expect(await contingencies.overview(organizationId)).toEqual({
          regime: { authority: 'DGII', termDays: 15, replacementDays: 30, issuesElectronically: false, branches: [] },
          contingencies: [],
        });
        await register('E31');
        expect((await contingencies.overview(organizationId)).regime?.issuesElectronically).toBe(true);
        // An authority with no such regime: there is nothing to offer.
        await db.admin.query(`UPDATE organizations SET country = 'US' WHERE id = $1`, [organizationId]);
        expect(await contingencies.overview(organizationId)).toEqual({ regime: null, contingencies: [] });
      }));

    it('refuses what the authority would not accept, and one open at a time', () =>
      db.asTenant(organizationId, async () => {
        await expect(
          contingencies.declare(organizationId, null, { scope: FiscalContingencyScope.PARTIAL, reason: 'Falla' }),
        ).rejects.toMatchObject({ messageKey: 'einvoicing.contingency_partial_needs_branches' });
        await expect(
          contingencies.declare(organizationId, null, { scope: FiscalContingencyScope.TOTAL, branchIds: [await newId(db.admin)], reason: 'Falla' }),
        ).rejects.toMatchObject({ messageKey: 'einvoicing.contingency_total_names_no_branches' });
        await expect(
          contingencies.declare(organizationId, null, { scope: FiscalContingencyScope.PARTIAL, branchIds: [await newId(db.admin)], reason: 'Falla' }),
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
      }));

    it('the database itself keeps one open per company', () =>
      db.asTenant(organizationId, async () => {
        const insert = () =>
          db.admin.query(
            `INSERT INTO fiscal_contingencies (organization_id, country_code, scope, reason, started_at) VALUES ($1, 'DO', 'TOTAL', 'x', now())`,
            [organizationId],
          );
        await insert();
        await expect(insert()).rejects.toMatchObject({ code: '23505' });
      }));
  });

  describe('replacement (art. 41)', () => {
    it('replaces each serie B issued under it with the equivalent e-CF, citing it with code 4, once', () =>
      db.asTenant(organizationId, async () => {
        await register('E31');
        const id = await endedContingency();
        const issuedAt = yesterday();
        const inside = await paperInvoice('B0100000042', issuedAt);
        const before = await paperInvoice('B0100000041', new Date(Date.now() - 3 * DAY));

        await expect(replacements.replace(organizationId, { invoiceId: inside })).rejects.toMatchObject({
          messageKey: 'einvoicing.replacement_contingency_still_open',
        });
        await contingencies.end(organizationId, id, null, {});

        const due = await replacements.list(organizationId, { state: 'PENDING' });
        expect(due.items).toEqual([
          expect.objectContaining({
            kind: 'INVOICE',
            invoiceId: inside,
            fiscalNumber: 'B0100000042',
            documentType: 'B01',
            electronicType: 'E31',
            party: 'Cliente QA',
            total: 1180,
            currencyCode: 'DOP',
            overdue: false,
            replacement: null,
          }),
        ]);
        expect(due.items[0].deadline?.getTime()).toBeGreaterThan(Date.now() + 29 * DAY);

        const submission = await replacements.replace(organizationId, { invoiceId: inside });
        expect(submission).toMatchObject({
          status: FiscalSubmissionStatus.ACCEPTED,
          fiscalNumber: 'E310000000001',
          documentType: 'E31',
          replacesFiscalNumber: 'B0100000042',
          contingencyId: id,
        });
        // The regime built the REPLACING document, citing the paper one with code 4.
        expect(built).toHaveLength(1);
        expect(built[0].invoice.fiscalNumber).toBe('E310000000001');
        expect(built[0].invoice.fiscalDocumentType).toBe('E31');
        expect(built[0].replaces).toEqual({ fiscalNumber: 'B0100000042', issuedOn: issuedAt.toISOString().slice(0, 10), referenceCode: '4' });
        // The buyer's document is still the paper one.
        const [invoice] = await db.admin.query(`SELECT fiscal_number FROM invoices WHERE id = $1`, [inside]);
        expect(invoice.fiscal_number).toBe('B0100000042');

        await expect(replacements.replace(organizationId, { invoiceId: inside })).rejects.toMatchObject({
          messageKey: 'einvoicing.replacement_already_issued',
          params: { number: 'B0100000042', replacement: 'E310000000001' },
        });
        await expect(replacements.replace(organizationId, { invoiceId: before })).rejects.toMatchObject({
          messageKey: 'einvoicing.replacement_outside_contingency',
        });
        await expect(replacements.replace(organizationId, { invoiceId: inside, posSaleId: inside })).rejects.toMatchObject({
          messageKey: 'einvoicing.replacement_names_one_document',
        });
        const [listed] = (await contingencies.overview(organizationId)).contingencies;
        expect(listed).toMatchObject({ documents: 1, pending: 0, inProcess: 0, attention: 0, replaced: 1 });
      }));

    it('a till’s sales and its credit notes too, each by its own type', () =>
      db.asTenant(organizationId, async () => {
        await register('E32');
        await register('E34');
        const id = await endedContingency();
        const sale = await paperSale('B0200000007', yesterday());
        const note = await paperReturn(sale, 'B0400000003', yesterday(60_000));
        await contingencies.end(organizationId, id, null, {});

        const { items } = await replacements.list(organizationId, { contingencyId: id });
        expect(items.map(({ kind, fiscalNumber, electronicType }) => [kind, fiscalNumber, electronicType])).toEqual([
          ['POS_SALE', 'B0200000007', 'E32'],
          ['POS_RETURN', 'B0400000003', 'E34'],
        ]);
        expect(await replacements.replace(organizationId, { posSaleId: sale })).toMatchObject({ fiscalNumber: 'E320000000001', status: 'ACCEPTED' });
        expect(await replacements.replace(organizationId, { posSaleReturnId: note })).toMatchObject({
          fiscalNumber: 'E340000000001',
          status: 'ACCEPTED',
          replacesFiscalNumber: 'B0400000003',
        });
        expect((await contingencies.overview(organizationId)).contingencies[0]).toMatchObject({ documents: 2, replaced: 2 });
      }));

    it('a document voided since is not replaced; one a credit note reversed is', () =>
      db.asTenant(organizationId, async () => {
        await register('E31');
        await register('E32');
        const id = await endedContingency();
        const voided = await paperInvoice('B0100000060', yesterday());
        const credited = await paperInvoice('B0100000061', yesterday(1000));
        await db.admin.query(`UPDATE invoices SET status = 'Void', cancellation_mode = 'REPORTED', cancellation_reason_code = '05' WHERE id = $1`, [voided]);
        await db.admin.query(`UPDATE invoices SET status = 'Void', cancellation_mode = 'CREDIT_NOTE' WHERE id = $1`, [credited]);
        const cancelled = await paperSale('B0200000060', yesterday(), 'CANCELLED');
        await contingencies.end(organizationId, id, null, {});

        expect((await replacements.list(organizationId)).items.map((item) => item.fiscalNumber)).toEqual(['B0100000061']);
        for (const ref of [{ invoiceId: voided }, { posSaleId: cancelled }]) {
          await expect(replacements.replace(organizationId, ref)).rejects.toMatchObject({ messageKey: 'einvoicing.replacement_document_annulled' });
        }
        expect(await cursorOf('E31')).toBe(0);
      }));

    it('is replaced only once the authority accepts it: a rejected one asks for a person, and goes again corrected', () =>
      db.asTenant(organizationId, async () => {
        await register('E31');
        const id = await endedContingency();
        const invoiceId = await paperInvoice('B0100000070', yesterday());
        await contingencies.end(organizationId, id, null, {});

        verdict = { status: 'REJECTED', trackingId: 'TRACK-1', messages: ['El RNC del comprador no es válido.'], sequenceConsumed: false };
        await replacements.replace(organizationId, { invoiceId });
        expect((await contingencies.overview(organizationId)).contingencies[0]).toMatchObject({ documents: 1, replaced: 0, attention: 1 });
        const { items, counts } = await replacements.list(organizationId, { state: 'ATTENTION' });
        expect(counts).toEqual({ PENDING: 0, IN_PROCESS: 0, ATTENTION: 1, REPLACED: 0 });
        expect(items[0].replacement).toMatchObject({
          fiscalNumber: 'E310000000001',
          status: 'REJECTED',
          cause: 'REJECTED',
          authorityMessages: [expect.objectContaining({ text: 'El RNC del comprador no es válido.' })],
        });

        verdict = { status: 'ACCEPTED', trackingId: 'TRACK-2', messages: [] };
        const again = await replacements.reissue(organizationId, items[0].replacement?.submissionId as string, 'RNC corregido', null);
        // The DGII said the number was not spent: the corrected document carries it.
        expect(again).toMatchObject({ fiscalNumber: 'E310000000001', status: 'ACCEPTED', replacesFiscalNumber: 'B0100000070' });
        expect((await contingencies.overview(organizationId)).contingencies[0]).toMatchObject({ replaced: 1, attention: 0 });
        // An ordinary document's submission is not a replacement, and is not sent again from here.
        await expect(replacements.reissue(organizationId, await newId(db.admin), 'x y z', null)).rejects.toMatchObject({
          messageKey: 'einvoicing.replacement_not_found',
        });
      }));

    it('spends no number on one the regime refuses, nor where the company cannot sign', () =>
      db.asTenant(organizationId, async () => {
        await register('E31');
        const id = await endedContingency();
        const invoiceId = await paperInvoice('B0100000080', yesterday());
        await contingencies.end(organizationId, id, null, {});

        refused = () => true;
        await expect(replacements.replace(organizationId, { invoiceId })).rejects.toMatchObject({
          messageKey: 'einvoicing.document_refused_before_numbering',
        });
        refused = () => false;
        ready = async () => {
          throw new Error('no certificate');
        };
        await expect(replacements.replace(organizationId, { invoiceId })).rejects.toThrow('no certificate');
        expect(await cursorOf('E31')).toBe(0);
        expect((await replacements.list(organizationId)).counts).toMatchObject({ PENDING: 1 });
      }));

    it('replaces the pending ones some at a time, answers before sending, and says which could not be', () =>
      db.asTenant(organizationId, async () => {
        await register('E31', 1, 2);
        const id = await endedContingency();
        for (let i = 0; i < 4; i++) await paperInvoice(`B010000009${i}`, yesterday(i * 60_000));
        await expect(replacements.replaceBatch(organizationId, id)).rejects.toMatchObject({
          messageKey: 'einvoicing.replacement_contingency_still_open',
        });
        await contingencies.end(organizationId, id, null, {});

        // The second is one the regime refuses: reported, and the batch goes on.
        refused = (context) => context.replaces?.fiscalNumber === 'B0100000091';
        const first = await replacements.replaceBatch(organizationId, id, { limit: 2 });
        expect(first.replaced).toEqual([{ number: 'B0100000090', replacement: 'E310000000001' }]);
        expect(first.failed).toEqual([
          { number: 'B0100000091', messageKey: 'einvoicing.document_refused_before_numbering', params: expect.objectContaining({ type: 'E31' }) },
        ]);
        expect(first.next).not.toBeNull();

        // It goes on from there: the refused one is not tried again in the same run, and the range,
        // which holds two numbers, has one left.
        const second = await replacements.replaceBatch(organizationId, id, { limit: 5, after: first.next });
        expect(second.replaced).toEqual([{ number: 'B0100000092', replacement: 'E310000000002' }]);
        expect(second.failed).toEqual([
          { number: 'B0100000093', messageKey: 'einvoicing.authorized_range_type_type_exhausted_range', params: expect.anything() },
        ]);
        expect(second.next).toBeNull();
        await settledAs('E310000000001', 'ACCEPTED');
        await settledAs('E310000000002', 'ACCEPTED');
        expect(await replacements.list(organizationId, { contingencyId: id, state: 'PENDING' })).toMatchObject({
          items: [{ fiscalNumber: 'B0100000091' }, { fiscalNumber: 'B0100000093' }],
          counts: { PENDING: 2, IN_PROCESS: 0, ATTENTION: 0, REPLACED: 2 },
        });
      }));

    it('lists a page at a time', () =>
      db.asTenant(organizationId, async () => {
        const id = await endedContingency();
        for (let i = 0; i < 5; i++) await paperSale(`B020000010${i}`, yesterday(i * 60_000));
        const page = await replacements.list(organizationId, { contingencyId: id, limit: 2, offset: 2 });
        expect(page.items.map((item) => item.fiscalNumber)).toEqual(['B0200000102', 'B0200000103']);
        expect(page.counts.PENDING).toBe(5);
        // While the contingency is open there is no deadline yet.
        expect(page.items[0].deadline).toBeNull();
      }));
  });

  describe('the state of the exchange with the authority (QA-18)', () => {
    const owe = async (fiscalNumber: string, status: string, contingencySince: Date | null, extra = '') => {
      const invoiceId = await paperInvoice(fiscalNumber, yesterday());
      await db.admin.query(
        `INSERT INTO fiscal_submissions (organization_id, invoice_id, country_code, regime, fiscal_number, document_type, status, contingency_since, created_at${extra ? ', review_required_at' : ''})
         VALUES ($1, $2, 'DO', 'DGII e-CF', $3, 'E31', $4, $5, $6${extra ? ', now()' : ''})`,
        // Registered here, then found that the authority did not answer: never the other way round.
        [organizationId, invoiceId, fiscalNumber, status, contingencySince, contingencySince ?? new Date()],
      );
    };

    it('during an outage, says since when, what waits, and that the term has not started', () =>
      db.asTenant(organizationId, async () => {
        const since = new Date(Date.now() - 3 * 60 * 60 * 1000);
        await db.admin.query(
          `INSERT INTO fiscal_authority_reachability (organization_id, country_code, unreachable_since, unreachable_at) VALUES ($1, 'DO', $2, now())`,
          [organizationId, since],
        );
        await owe('E310000000201', 'CONTINGENCY', since);
        await owe('E310000000202', 'CONTINGENCY', new Date());
        await owe('E310000000203', 'SENT', null);
        await owe('E310000000204', 'ERROR', null, 'review');
        await owe('E310000000205', 'ACCEPTED', null);

        const status = await authority.status(organizationId, 'DO');
        expect(status).toMatchObject({
          authority: 'DGII',
          exchange: { unreachableSince: since, recoveredAt: null, announcedAvailable: null },
          documents: { waiting: 2, owedFromOutage: 2, oldestOwedSince: since, termHours: 72, deadline: null, overdue: false, awaitingVerdict: 1, needsReview: 1 },
          declarations: { waiting: 0, oldestWaitingSince: null },
        });
        expect(status.documents.oldest.map((document) => document.fiscalNumber)).toEqual(['E310000000201', 'E310000000202']);
      }));

    it('once the authority answers again, seventy-two hours from then', () =>
      db.asTenant(organizationId, async () => {
        const recoveredAt = new Date(Date.now() - 73 * 60 * 60 * 1000);
        await db.admin.query(`INSERT INTO fiscal_authority_reachability (organization_id, country_code, recovered_at) VALUES ($1, 'DO', $2)`, [organizationId, recoveredAt]);
        expect((await authority.status(organizationId, 'DO')).documents).toMatchObject({ waiting: 0, deadline: null, overdue: false });
        await owe('E310000000211', 'CONTINGENCY', new Date(Date.now() - 90 * 60 * 60 * 1000));
        expect((await authority.status(organizationId, 'DO')).documents).toMatchObject({
          owedFromOutage: 1,
          deadline: new Date(recoveredAt.getTime() + 72 * 60 * 60 * 1000),
          overdue: true,
        });
      }));
  });
});
