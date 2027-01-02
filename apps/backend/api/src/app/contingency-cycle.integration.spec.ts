import { ConfigService } from '@nestjs/config';
import { IdentityDocumentService } from './localization/services/identity-document.service';
import { IdentityDocumentType } from './localization/entities/identity-document-type.entity';
import {
  AppRoleHarness,
  describeWithDb,
  openAppRoleHarness,
  purgeFiscalRecords,
} from './common/database/testing/integration-db';
import { createTestTaxpayer } from './common/database/testing/test-taxpayer';
import { IssuedFiscalNumbersRegistry } from './contracts/fiscal-records/issued-fiscal-numbers.registry';
import { SelfIssuedPurchaseRegistry } from './contracts/fiscal-records/self-issued-purchase.contract';
import { FiscalContingencyScope } from './einvoicing/entities/fiscal-contingency.entity';
import { DgiiSchemaValidatorService } from './einvoicing/regimes/do/dgii-schema-validator.service';
import { DgiiRegimeAdapter } from './einvoicing/regimes/do/dgii.adapter';
import { EcfValidatorService } from './einvoicing/regimes/do/ecf-validator.service';
import { EcfXmlBuilderService } from './einvoicing/regimes/do/ecf-xml-builder.service';
import type { SealedFiscalDocument } from './einvoicing/regimes/fiscal-regime.types';
import { AuthorityConductService } from './einvoicing/services/authority-conduct.service';
import { CertificateVaultService } from './einvoicing/services/certificate-vault.service';
import { ContingencyReplacementsService } from './einvoicing/services/contingency-replacements.service';
import { FiscalContingencyService } from './einvoicing/services/fiscal-contingency.service';
import { FiscalRangeService } from './einvoicing/services/fiscal-range.service';
import { FiscalRejectionService } from './einvoicing/services/fiscal-rejection.service';
import { FiscalSubmissionService } from './einvoicing/services/fiscal-submission.service';
import { FiscalAdapterFactory } from './invoices/adapters/fiscal-adapter.factory';
import { InvoiceIssuedFiscalNumbers } from './invoices/issued-fiscal-numbers.source';
import type { ProcessSaleDto } from './pos/dto/process-sale.dto';
import { PosSale } from './pos/entities/pos-sale.entity';
import { PosShift } from './pos/entities/pos-shift.entity';
import { PosIssuedFiscalNumbers } from './pos/issued-fiscal-numbers.source';
import { PosOfflineNumbersService } from './pos/pos-offline-numbers.service';
import { PosOfflinePolicyService } from './pos/pos-offline-policy.service';
import { OfflineSigningKitService } from './einvoicing/services/offline-signing-kit.service';
import { PosReturnsService } from './pos/pos-returns.service';
import { PosService } from './pos/pos.service';
import { taxCalculationFor } from './taxes/contracts/tax-calculation.testing';

/**
 * R-03 (audit 2026-12-18), acceptance of T1.4: a contingency from one end to the other, as a company
 * lives it. Its till loses the connection and sells on paper; back online, those sales wait until
 * the contingency is declared, and then they are taken; the till goes on selling on paper, and takes
 * goods back; the contingency ends, and within its thirty days every paper document is replaced by
 * the e-CF that cites it (Decreto 587-24, arts. 40 and 41).
 *
 * Against PostgreSQL and at the composition root, which is the one place that knows both the tills
 * and electronic invoicing. Real: the till, its reserved numbers, the ranges, the numbering, the
 * outbox, the DGII's builder, its rules and its XSD. Stood in for: the certificate, the signature and
 * the DGII's answer, and the ledger, which has its own tests.
 */
describeWithDb('a contingency, from the first paper sale to its last replacement (R-03, T1.4)', () => {
  jest.setTimeout(120_000);

  /** The company's RNC, drawn for each test: a fixed one is shared with other suites (`UQ_organizations_tax_id_country`). */
  let RNC: string;
  const TILL = 'CAJA-1';
  const HOUR = 3_600_000;

  let db: AppRoleHarness;
  let organizationId: string;
  let product: string;
  let till: PosService;
  let returns: PosReturnsService;
  let offline: PosOfflineNumbersService;
  let contingencies: FiscalContingencyService;
  let replacements: ContingencyReplacementsService;
  let ranges: FiscalRangeService;
  /** The XML of every document sent, in order. */
  let sent: string[] = [];
  const cashier = { id: '', organizationId: '', permissions: ['pos:operate', 'pos:manage_shifts'] };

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
      return { status: 'ACCEPTED', messages: [], trackingId: `00000000-0000-4000-8000-${String(sent.length).padStart(12, '0')}` } as never;
    });
    const regimes = { forCountry: (country: string | null) => ((country ?? '').toUpperCase() === 'DO' ? adapter : null) };
    const issued = new IssuedFiscalNumbersRegistry();
    new InvoiceIssuedFiscalNumbers(issued).onModuleInit();
    new PosIssuedFiscalNumbers(issued).onModuleInit();
    ranges = new FiscalRangeService(new CertificateVaultService({ get: () => 'clave-de-pruebas-suficientemente-larga' } as unknown as ConfigService), issued);
    const signing = { assertReadyToSign: async () => undefined } as never;
    const purchases = new SelfIssuedPurchaseRegistry();
    const submissions = new FiscalSubmissionService(
      db.uow,
      regimes as never,
      { t: (key: string) => key } as never,
      { isConfigured: async () => true } as never,
      new AuthorityConductService(db.uow),
      purchases,
    );
    const rejections = new FiscalRejectionService(db.uow, ranges);
    contingencies = new FiscalContingencyService(db.uow);
    replacements = new ContingencyReplacementsService(db.uow, ranges, submissions, regimes as never, rejections, signing, purchases);

    const numbering = new FiscalAdapterFactory(ranges, db.uow);
    const ledger = { post: async () => undefined, postReturn: async () => undefined, reverse: async () => undefined } as never;
    // The catalogue holds a service: no shelf to take it from.
    const stock = { hold: async () => undefined } as never;
    const kits = new OfflineSigningKitService(regimes as never, signing);
    offline = new PosOfflineNumbersService(db.uow, numbering, contingencies, new PosOfflinePolicyService(db.uow, numbering, kits, {} as never), kits, ranges);
    till = new PosService(
      db.uow.getRepository(PosShift),
      db.uow.getRepository(PosSale),
      stock,
      db.uow,
      ledger,
      numbering,
      { resolve: async () => [] } as never,
      {} as never,
      taxCalculationFor(),
      submissions,
      signing,
      contingencies,
      offline,
      {} as never,
      new IdentityDocumentService(db.uow.getRepository(IdentityDocumentType)),
      rejections,
    );
    returns = new PosReturnsService(db.uow, stock, ledger, numbering, submissions, signing, contingencies);
  });

  beforeEach(async () => {
    sent = [];
    ({ id: organizationId, taxId: RNC } = await createTestTaxpayer(db.admin, 'QA-Contingencia'));
    await db.admin.query(
      `UPDATE organizations SET legal_name = 'Emisor QA SRL', address = 'Av. Winston Churchill 1',
              timezone = 'America/Santo_Domingo', fiscal_profile = '{"tipoIngreso": "01"}' WHERE id = $1`,
      [organizationId],
    );
    await db.admin.query(`INSERT INTO organization_settings (organization_id, base_currency) VALUES ($1, 'DOP')`, [organizationId]);
    [{ id: product }] = await db.admin.query(
      `INSERT INTO products (organization_id, name, sku, price, kind, tax_treatment, tax_rate) VALUES ($1, 'Corte de cabello', 'SRV-1', 100, 'SERVICE', 'TAXED', 0.18) RETURNING id`,
      [organizationId],
    );
    [{ id: cashier.id }] = await db.admin.query('SELECT gen_random_uuid() AS id');
    cashier.organizationId = organizationId;
    const [{ today }] = await db.admin.query(`SELECT to_char(now() AT TIME ZONE 'America/Santo_Domingo', 'YYYY-MM-DD') AS today`);
    for (const documentType of ['B01', 'B02', 'B04', 'E31', 'E32', 'E34']) {
      await db.uow.within(organizationId, () => db.uow.transaction((manager) =>
        ranges.register(manager, {
          organizationId,
          countryCode: 'DO',
          documentType,
          startsAt: 1,
          endsAt: 100,
          validUntil: `${Number(today.slice(0, 4)) + 1}-12-31`,
          today,
        }),
      ));
    }
    // The till opened three hours ago; everything below happens since.
    await db.admin.query(
      `INSERT INTO pos_shifts (organization_id, "terminalId", "userId", "openingBalance", "openedAt") VALUES ($1, $2, $3, 0, now() - interval '3 hours')`,
      [organizationId, TILL, cashier.id],
    );
  });

  afterEach(async () => {
    // A transmission runs after the commit and on its own connection: let it finish first.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await purgeFiscalRecords(
      db.admin,
      ['fiscal_reusable_numbers', 'fiscal_submissions', 'pos_sale_returns', 'pos_offline_numbers', 'pos_sales', 'pos_shifts']
        .map((table) => [`DELETE FROM ${table} WHERE organization_id = $1`, [organizationId]] as [string, unknown[]])
        .concat([[`DELETE FROM organizations WHERE id = $1`, [organizationId]]]),
    );
  });

  afterAll(async () => {
    await db?.close();
  });

  const ring = (over: Partial<ProcessSaleDto> = {}) =>
    till.processSale(
      organizationId,
      cashier as never,
      {
        terminalId: TILL,
        items: [{ productId: product, price: 100, quantity: 1 }],
        subtotal: 100,
        tax: 18,
        total: 118,
        payments: [{ method: 'cash', amount: 118 }],
        ...over,
      } as ProcessSaleDto,
    );
  const settled = async () => {
    for (let i = 0; i < 100; i++) {
      const [{ open }] = await db.admin.query(`SELECT count(*)::int AS open FROM fiscal_submissions WHERE organization_id = $1 AND status <> 'ACCEPTED'`, [organizationId]);
      if (open === 0) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Sin aceptar: ${JSON.stringify(await db.admin.query(`SELECT fiscal_number, status, last_error, refusal FROM fiscal_submissions WHERE organization_id = $1`, [organizationId]))}`);
  };

  it('declares it, sells on paper, hands over what was rung offline and replaces it all within thirty days', () =>
    db.asTenant(organizationId, async () => {
      // Online, the till keeps the comprobantes it will need offline.
      const { numbers } = await offline.reserve(organizationId, cashier.id, { terminalId: TILL, count: 3 });
      expect(numbers.map((number) => number.fiscalNumber)).toEqual(['B0200000001', 'B0200000002', 'B0200000003']);

      // A customer buys while everything works.
      const before = await ring();
      expect(before.fiscalNumber).toBe('E320000000001');
      await settled();
      sent = [];

      // The connection fails, and two customers leave with a paper ticket each.
      const failedAt = Date.now() - 2 * HOUR;
      const rungOffline = numbers.slice(0, 2).map((number, index) => ({ fiscalNumber: number.fiscalNumber, issuedAt: new Date(failedAt + (index + 1) * 600_000) }));

      // Back online, a company that issues e-CF hands paper to nobody without having declared why.
      await expect(ring({ offline: rungOffline[0] })).rejects.toMatchObject({ messageKey: 'einvoicing.paper_document_requires_contingency' });
      expect(await db.admin.query(`SELECT 1 FROM pos_sales WHERE organization_id = $1`, [organizationId])).toHaveLength(1);

      // Declared from the moment it began, it covers what was rung meanwhile.
      const contingency = await contingencies.declare(organizationId, cashier.id, {
        scope: FiscalContingencyScope.TOTAL,
        reason: 'Avería del proveedor de internet',
        startedAt: new Date(failedAt),
      });
      for (const sale of rungOffline) {
        expect(await ring({ offline: sale })).toMatchObject({ fiscalNumber: sale.fiscalNumber, createdAt: sale.issuedAt });
      }

      // While it lasts the till hands paper: a ticket, one that credits the tax, and a credit note.
      const ticket = await ring();
      const credit = await ring({ customerTaxId: '101234563', customerName: 'Comprador SRL' });
      expect([ticket.fiscalDocumentType, credit.fiscalDocumentType]).toEqual(['B02', 'B01']);
      // The buyer stored with the document the catalogue recognised: what the 607 files (L-8b).
      expect(credit).toMatchObject({ customerTaxId: '101234563', customerTaxIdType: 'RNC', customerTaxIdCountry: 'DO' });
      // The note too, of what it sold on paper and of what it sold with an e-CF: it cannot issue one.
      const refund = (saleId: string) =>
        returns.returnSale(
          organizationId,
          saleId,
          { terminalId: TILL, reason: 'Servicio no prestado', refundMethod: 'cash', lines: [{ lineIndex: 0, quantity: 1 }] } as never,
          cashier as never,
        );
      const notes = [await refund(credit.id), await refund(before.id)];
      expect(notes.map((note) => note.fiscalDocumentType)).toEqual(['B04', 'B04']);
      expect(sent).toEqual([]);

      // Nothing is replaced while the company still cannot issue e-CF.
      await expect(replacements.replaceBatch(organizationId, contingency.id)).rejects.toMatchObject({ messageKey: 'einvoicing.replacement_contingency_still_open' });
      expect((await replacements.list(organizationId)).counts).toMatchObject({ PENDING: 6, REPLACED: 0 });

      // It ends, and the till is electronic again.
      await contingencies.end(organizationId, contingency.id, cashier.id, {});
      const electronic = await ring();
      expect(electronic).toMatchObject({ fiscalNumber: 'E320000000002', fiscalDocumentType: 'E32' });
      await settled();
      sent = [];

      // Within the thirty days, all of it, in the order it was issued and two at a time.
      const outcomes = [];
      let after: string | null = null;
      do {
        const batch = await replacements.replaceBatch(organizationId, contingency.id, { limit: 2, after });
        expect(batch.failed).toEqual([]);
        outcomes.push(...batch.replaced);
        after = batch.next;
      } while (after);
      expect(outcomes).toEqual([
        { number: 'B0200000001', replacement: 'E320000000003' },
        { number: 'B0200000002', replacement: 'E320000000004' },
        { number: ticket.fiscalNumber, replacement: 'E320000000005' },
        { number: credit.fiscalNumber, replacement: 'E310000000001' },
        { number: notes[0].fiscalNumber, replacement: 'E340000000001' },
        { number: notes[1].fiscalNumber, replacement: 'E340000000002' },
      ]);
      await settled();

      // Each e-CF cites the paper it replaces, as the DGII asks (CodigoModificacion 4).
      for (const { number, replacement } of outcomes) {
        const xml = sent.find((payload) => payload.includes(`<eNCF>${replacement}</eNCF>`));
        expect(xml).toContain(`<NCFModificado>${number}</NCFModificado>`);
        expect(xml).toContain('<CodigoModificacion>4</CodigoModificacion>');
      }
      const { items, counts } = await replacements.list(organizationId);
      expect(counts).toEqual({ PENDING: 0, IN_PROCESS: 0, ATTENTION: 0, REPLACED: 6 });
      expect(items.every((item) => !item.overdue && item.deadline !== null)).toBe(true);

      // The customer's ticket stays what it was: only the DGII is told of the e-CF.
      expect(await till.withFiscalStamp(organizationId, credit)).toMatchObject({ fiscalNumber: credit.fiscalNumber, fiscalStamp: null });
      // And there is nothing left to replace.
      expect(await replacements.replaceBatch(organizationId, contingency.id)).toEqual({ replaced: [], failed: [], next: null });
    }));
});
