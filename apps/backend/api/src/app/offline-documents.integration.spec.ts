import { randomUUID, webcrypto } from 'node:crypto';
import { IdentityDocumentService } from './localization/services/identity-document.service';
import { IdentityDocumentType } from './localization/entities/identity-document-type.entity';
import { ConfigService } from '@nestjs/config';
import { EcfOfflineProfile, buildTillEcf, ecfSchemaName, signTillEcf } from '@virtex/shared/ecf';
import { netTenders, percentageOf, roundAmount, sumAmounts } from '@virtex/shared/money';
import { OfflineSigningKit, createDeviceKeyPair, deviceKeyFingerprint, devicePublicKey, internalNumberOf, openSigningKey } from '@virtex/shared/offline-signing';
import {
  AppRoleHarness,
  describeWithDb,
  openAppRoleHarness,
  purgeFiscalRecords,
} from './common/database/testing/integration-db';
import { createTestTaxpayer, uniqueTestTaxId } from './common/database/testing/test-taxpayer';
import { testSigningCertificate } from './common/testing/test-signing-certificate';
import { IssuedFiscalNumbersRegistry } from './contracts/fiscal-records/issued-fiscal-numbers.registry';
import { SelfIssuedPurchaseRegistry } from './contracts/fiscal-records/self-issued-purchase.contract';
import { DgiiOfflineIssuingService } from './einvoicing/regimes/do/dgii-offline-issuing.service';
import { DgiiSchemaValidatorService } from './einvoicing/regimes/do/dgii-schema-validator.service';
import { DgiiRegimeAdapter } from './einvoicing/regimes/do/dgii.adapter';
import { EcfSignerService } from './einvoicing/regimes/do/ecf-signer.service';
import { EcfValidatorService } from './einvoicing/regimes/do/ecf-validator.service';
import { EcfXmlBuilderService } from './einvoicing/regimes/do/ecf-xml-builder.service';
import type { SealedFiscalDocument } from './einvoicing/regimes/fiscal-regime.types';
import { AuthorityConductService } from './einvoicing/services/authority-conduct.service';
import { AuthorityStatusService } from './einvoicing/services/authority-status.service';
import { CertificateVaultService } from './einvoicing/services/certificate-vault.service';
import { FiscalContingencyService } from './einvoicing/services/fiscal-contingency.service';
import { FiscalRangeService } from './einvoicing/services/fiscal-range.service';
import { FiscalRejectionService } from './einvoicing/services/fiscal-rejection.service';
import { FiscalSubmissionService } from './einvoicing/services/fiscal-submission.service';
import { OfflineSigningKitService } from './einvoicing/services/offline-signing-kit.service';
import { StockLedgerService } from './inventory/stock-ledger.service';
import { InventoryService } from './inventory/inventory.service';
import { FiscalAdapterFactory } from './invoices/adapters/fiscal-adapter.factory';
import type { ProcessSaleDto } from './pos/dto/process-sale.dto';
import { PosSale } from './pos/entities/pos-sale.entity';
import { PosShift } from './pos/entities/pos-shift.entity';
import { PosIssuedFiscalNumbers } from './pos/issued-fiscal-numbers.source';
import { PosOfflineDocumentsService } from './pos/pos-offline-documents.service';
import { PosOfflineNumbersService } from './pos/pos-offline-numbers.service';
import { PosOfflinePolicyService } from './pos/pos-offline-policy.service';
import { PosReturnsService } from './pos/pos-returns.service';
import { PosService } from './pos/pos.service';
import { PosSigningDevicesService } from './pos/pos-signing-devices.service';
import { GoodsOfSaleService } from './sales/services/goods-of-sale.service';
import { taxCalculationFor } from './taxes/contracts/tax-calculation.testing';

type Settlement = Array<{ method: 'cash' | 'card' | 'transfer' | 'other'; amount: number }>;

/**
 * R-05 (audit 2026-12-18), acceptance of T2.1: a sale rung without connection produces a signed,
 * valid e-CF, which goes to the DGII when the connection is back — that very document, and only if it
 * is what its sale says and an authorised till signed it.
 *
 * Against PostgreSQL. Real: the authorisation and its kit, the till's signature with WebCrypto as a
 * browser makes it, the numbers, the sale, its stock, the outbox, the DGII's rules and XSD, the
 * verification of the signature. Stood in for: the storage of the certificate, the DGII's answer,
 * the ledger and the audit trail, which have their own tests.
 */
describeWithDb('a sale whose e-CF its till signed without connection (R-05, T2.1)', () => {
  jest.setTimeout(120_000);

  // The company's RNC is the suite's own, drawn for this run, and so is the certificate made for it:
  // the RNC of a file on disk was shared with two other suites, which then could not run at once
  // (`UQ_organizations_tax_id_country`).
  const RNC = uniqueTestTaxId('DO');
  const TILL = 'CAJA-1';
  const HOUR = 3_600_000;
  const CASHIER = randomUUID();
  const OTHER_CASHIER = randomUUID();
  const operator = (id: string, ...permissions: string[]) => ({ id, organizationId, permissions: ['pos:operate', ...permissions] }) as never;

  let db: AppRoleHarness;
  let organizationId: string;
  let haircut: string;
  let shampoo: string;
  let warehouse: string;
  let till: PosService;
  let returns: PosReturnsService;
  let documents: PosOfflineDocumentsService;
  let offline: PosOfflineNumbersService;
  let policies: PosOfflinePolicyService;
  let devices: PosSigningDevicesService;
  let ranges: FiscalRangeService;
  let authority: AuthorityStatusService;
  let contingencies: FiscalContingencyService;
  /** What reached the DGII, and what it says to each. */
  let sent: string[] = [];
  let answer: () => Promise<unknown>;
  let audited: Array<{ entity: string; after: Record<string, unknown> }> = [];

  const vault = new CertificateVaultService({ get: () => 'clave-de-pruebas-suficientemente-larga' } as unknown as ConfigService);
  const certificate = vault.parsePkcs12(
    testSigningCertificate({ country: 'DO', taxId: RNC, name: 'Emisor QA SRL', password: 'virtex-pruebas' }),
    'virtex-pruebas',
  );
  const signer = new EcfSignerService();
  const schema = new DgiiSchemaValidatorService();

  beforeAll(async () => {
    db = await openAppRoleHarness();
    const config = {
      environmentFor: async () => 'TesteCF',
      httpTimeoutMs: 1_000,
      endpointsFor: async () => ({ timbre: 'https://timbre.test/ecf', timbreConsumo: 'https://timbre.test/fc' }),
    };
    const issuing = new DgiiOfflineIssuingService(config as never, new EcfValidatorService(), schema, signer);
    const adapter = new DgiiRegimeAdapter(
      {} as never, signer, new EcfXmlBuilderService(), new EcfValidatorService(), {} as never, {} as never, config as never, {} as never, {} as never, schema,
      undefined, issuing,
    );
    jest.spyOn(adapter, 'loadCertificate').mockResolvedValue(certificate as never);
    jest.spyOn(adapter, 'isTransmissionConfigured').mockResolvedValue(true);
    jest.spyOn(adapter, 'transmit').mockImplementation(async (document: SealedFiscalDocument) => {
      sent.push(document.payload);
      return (await answer()) as never;
    });
    const regimes = { forCountry: (country: string | null) => ((country ?? '').toUpperCase() === 'DO' ? adapter : null) };
    const issued = new IssuedFiscalNumbersRegistry();
    new PosIssuedFiscalNumbers(issued).onModuleInit();
    ranges = new FiscalRangeService(vault, issued);
    const signing = { assertReadyToSign: async () => undefined } as never;
    const audit = { recordChangesWithin: async (_manager: unknown, changes: typeof audited) => void audited.push(...changes) } as never;
    const submissions = new FiscalSubmissionService(
      db.uow, regimes as never, { t: (key: string) => key, translate: (key: string) => key } as never, { isConfigured: async () => true } as never, new AuthorityConductService(db.uow), new SelfIssuedPurchaseRegistry(),
    );
    authority = new AuthorityStatusService(db.uow, submissions);
    contingencies = new FiscalContingencyService(db.uow);
    const numbering = new FiscalAdapterFactory(ranges, db.uow);
    const ledger = { post: async () => undefined, postReturn: async () => undefined, reverse: async () => undefined } as never;
    const stock = new GoodsOfSaleService(new InventoryService({} as never, db.uow, {} as never, {} as never, new StockLedgerService(), {} as never));
    const kits = new OfflineSigningKitService(regimes as never, signing);
    policies = new PosOfflinePolicyService(db.uow, numbering, kits, audit);
    offline = new PosOfflineNumbersService(db.uow, numbering, contingencies, policies, kits, ranges);
    devices = new PosSigningDevicesService(db.uow, policies, kits, offline, audit);
    documents = new PosOfflineDocumentsService(db.uow, kits, audit);
    till = new PosService(
      db.uow.getRepository(PosShift), db.uow.getRepository(PosSale), stock, db.uow, ledger, numbering, { resolve: async () => [] } as never, {} as never, taxCalculationFor(),
      submissions, signing, contingencies, offline, documents, new IdentityDocumentService(db.uow.getRepository(IdentityDocumentType)),
      new FiscalRejectionService(db.uow, ranges),
    );
    returns = new PosReturnsService(db.uow, stock, ledger, numbering, submissions, signing, contingencies);
  });

  beforeEach(async () => {
    sent = [];
    audited = [];
    answer = async () => ({ status: 'ACCEPTED', messages: [], trackingId: randomUUID() });
    ({ id: organizationId } = await createTestTaxpayer(db.admin, 'QA-Firma-Caja', { taxId: RNC }));
    await db.admin.query(
      `UPDATE organizations SET legal_name = 'Emisor QA SRL', address = 'Av. Winston Churchill 1',
              timezone = 'America/Santo_Domingo', fiscal_profile = '{"tipoIngreso": "01"}' WHERE id = $1`,
      [organizationId],
    );
    await db.admin.query(`INSERT INTO organization_settings (organization_id, base_currency) VALUES ($1, 'DOP')`, [organizationId]);
    const product = async (name: string, kind: string, price: number): Promise<string> =>
      (
        await db.admin.query(
          `INSERT INTO products (organization_id, name, sku, price, kind, tax_treatment, tax_rate) VALUES ($1, $2, $2, $3, $4, 'TAXED', 0.18) RETURNING id`,
          [organizationId, name, price, kind],
        )
      )[0].id;
    haircut = await product('Corte de cabello', 'SERVICE', 100);
    shampoo = await product('Champú «Brisa» & sal', 'GOOD', 13.25);
    [{ id: warehouse }] = await db.admin.query(`INSERT INTO warehouses (organization_id, name, "isActive", is_default) VALUES ($1, 'Tienda', true, true) RETURNING id`, [organizationId]);
    await db.uow.within(organizationId, () => db.uow.transaction((manager) =>
      new StockLedgerService().move(manager, organizationId, {
        productId: shampoo, warehouseId: warehouse, quantity: 2, unitCost: 5, type: 'PURCHASE_RECEIPT' as never, reference: 'Inicial', sourceType: 'test', sourceId: null,
      }),
    ));
    const [{ today }] = await db.admin.query(`SELECT to_char(now() AT TIME ZONE 'America/Santo_Domingo', 'YYYY-MM-DD') AS today`);
    for (const documentType of ['B02', 'E31', 'E32', 'E34']) {
      await db.uow.within(organizationId, () => db.uow.transaction((manager) =>
        ranges.register(manager, {
          organizationId, countryCode: 'DO', documentType, startsAt: 1, endsAt: 100, validUntil: `${Number(today.slice(0, 4)) + 1}-12-31`, today,
        }),
      ));
    }
    await openShift();
    // The company's own decision, as a manager takes it: by the application, in the company's unit of work.
    await db.uow.within(organizationId, () => policies.save(organizationId, CASHIER, { signingEnabled: true, leaseHours: 72, consumerReserve: 5, taxpayerReserve: 2, paperReserve: 1 }));
  });

  afterEach(async () => {
    // A transmission runs after the commit and on its own connection: let it finish first.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await purgeFiscalRecords(
      db.admin,
      ['fiscal_reusable_numbers', 'fiscal_submissions', 'pos_sale_returns', 'pos_offline_numbers', 'pos_sales', 'pos_signing_leases', 'pos_signing_devices',
        'pos_offline_policies', 'pos_shifts', 'stock_movements', 'stock_levels', 'warehouses']
        .map((table) => [`DELETE FROM ${table} WHERE organization_id = $1`, [organizationId]] as [string, unknown[]])
        .concat([[`DELETE FROM organizations WHERE id = $1`, [organizationId]]]),
    );
  });

  afterAll(async () => {
    await db?.close();
  });

  const openShift = (terminalId = TILL, openedAgo = '3 hours') =>
    db.admin.query(
      `INSERT INTO pos_shifts (organization_id, "terminalId", "userId", "openingBalance", "openedAt") VALUES ($1, $2, $3, 500, now() - $4::interval)`,
      [organizationId, terminalId, CASHIER, openedAgo],
    );

  /** A device the company authorised, with its kit open and its numbers, as the till holds them. */
  const authorisedTill = async (terminalId = TILL) => {
    const pair = await createDeviceKeyPair(webcrypto as never);
    const publicKey = await devicePublicKey(webcrypto as never, pair);
    const { device } = await devices.request(organizationId, CASHIER, { terminalId, publicKey });
    const id = device?.id as string;
    await devices.authorize(organizationId, CASHIER, id, await deviceKeyFingerprint(webcrypto as never, publicKey));
    const kit = await devices.kit(organizationId, CASHIER, { terminalId, deviceId: id });
    // Delivered before the outage.
    await db.admin.query(`UPDATE pos_signing_leases SET issued_at = now() - interval '2 hours' WHERE id = $1`, [kit.leaseId]);
    const key = await openSigningKey(webcrypto as never, kit, pair.privateKey);
    const { numbers } = await offline.reserve(organizationId, CASHIER, { terminalId, deviceId: id });
    return { id, terminalId, kit, key, numbers };
  };
  type Till = Awaited<ReturnType<typeof authorisedTill>>;

  interface Ticket {
    type?: 'E31' | 'E32' | 'B02';
    issuedAt?: Date;
    lines?: Array<{ productId: string; name: string; price: number; quantity: number; isService: boolean; taxRate?: number }>;
    payments?: Settlement;
    buyer?: { taxId: string; name: string };
    attemptKey?: string;
  }

  /** What the till does with a sale it cannot send: signs its e-CF and keeps both. */
  const ringOffline = async (from: Till, ticket: Ticket = {}): Promise<{ dto: ProcessSaleDto; xml: string; securityCode: string; saleId: string }> => {
    const { kit, key } = from;
    const index = from.numbers.findIndex(({ documentType }) => documentType === (ticket.type ?? 'E32'));
    const [number] = from.numbers.splice(index, 1);
    const saleId = randomUUID();
    const issuedAt = ticket.issuedAt ?? new Date(Date.now() - HOUR);
    const lines = (ticket.lines ?? [
      { productId: haircut, name: 'Corte de cabello', price: 100, quantity: 1, isService: true },
      { productId: shampoo, name: 'Champú «Brisa» & sal', price: 13.25, quantity: 2, isService: false },
    ]).map((line) => {
      const taxRate = line.taxRate ?? 0.18;
      const base = roundAmount(line.price * line.quantity);
      return { ...line, taxRate, base, tax: percentageOf(base, taxRate * 100) };
    });
    const subtotal = sumAmounts(lines.map(({ base }) => base));
    const tax = sumAmounts(lines.map((line) => line.tax));
    const total = sumAmounts([subtotal, tax]);
    const payments = ticket.payments ?? [{ method: 'cash' as const, amount: 200 }];
    const change = roundAmount(sumAmounts(payments.map(({ amount }) => amount)) - total);
    const signed = await signTillEcf(
      kit.profile as unknown as EcfOfflineProfile,
      {
        internalNumber: internalNumberOf(saleId), fiscalNumber: number.fiscalNumber, numberExpiresOn: number.expiresOn, issuedAt,
        buyerTaxId: ticket.buyer?.taxId ?? null, buyerName: ticket.buyer?.name ?? null,
        lines: lines.map(({ name, quantity, price, taxRate, tax: lineTax, isService }) => ({ name, quantity, price, taxRate, tax: lineTax, isService })),
        settlement: netTenders(payments, change),
      },
      signingKey(kit, key),
    );
    return {
      saleId,
      xml: signed.xml,
      securityCode: signed.securityCode,
      dto: {
        terminalId: from.terminalId,
        items: lines.map(({ productId, name, price, quantity, taxRate, isService }) => ({ productId, productName: name, price, quantity, taxRate, isService })),
        subtotal, tax, total, payments,
        ...(ticket.buyer ? { customerName: ticket.buyer.name, customerTaxId: ticket.buyer.taxId } : {}),
        offline: {
          fiscalNumber: number.fiscalNumber, issuedAt, saleId, document: { leaseId: kit.leaseId, payload: signed.xml },
          ...(ticket.attemptKey ? { attemptKey: ticket.attemptKey } : {}),
        },
      } as ProcessSaleDto,
    };
  };
  const signingKey = (kit: OfflineSigningKit, key: webcrypto.CryptoKey) => ({
    certificate: kit.certificate.der,
    sign: async (data: Uint8Array) => new Uint8Array(await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5', key, data)),
    digest: async (data: Uint8Array) => new Uint8Array(await webcrypto.subtle.digest('SHA-256', data)),
  });
  const handOver = (dto: ProcessSaleDto, by = operator(CASHIER), key: string = randomUUID()) => till.processSale(organizationId, by, dto, key);
  const submissionOf = async (saleId: string) => (await db.admin.query(`SELECT * FROM fiscal_submissions WHERE pos_sale_id = $1`, [saleId]))[0];
  const until = async (saleId: string, status: string) => {
    for (let i = 0; i < 100; i += 1) {
      const row = await submissionOf(saleId);
      if (row?.status === status) return row;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`${saleId}: ${JSON.stringify(await submissionOf(saleId))}`);
  };
  const salesRecorded = async () => (await db.admin.query(`SELECT count(*)::int AS n FROM pos_sales WHERE organization_id = $1`, [organizationId]))[0].n;
  const onShelf = async () => Number((await db.admin.query(`SELECT quantity_on_hand AS q FROM stock_levels WHERE product_id = $1 AND warehouse_id = $2`, [shampoo, warehouse]))[0].q);

  it('is recorded as it was rung, and its e-CF sent as the customer has it', () =>
    db.asTenant(organizationId, async () => {
      const device = await authorisedTill();
      const rung = await ringOffline(device);
      const sale = await handOver(rung.dto);

      // 100.00 + 2 × 13.25, and 18 % of each line.
      expect(sale).toMatchObject({
        id: rung.saleId, fiscalNumber: 'E320000000001', fiscalDocumentType: 'E32', subtotal: 126.5, tax: 22.77, total: 149.27, changeDue: 50.73,
        cashierId: CASHIER, offlineLeaseId: device.kit.leaseId, createdAt: rung.dto.offline?.issuedAt, fiscalAttributes: { tipoIngreso: '01' },
      });
      expect(await onShelf()).toBe(0);

      const submission = await until(rung.saleId, 'ACCEPTED');
      expect(sent).toEqual([rung.xml]);
      expect(submission).toMatchObject({ payload: rung.xml, document_key: rung.securityCode, fiscal_number: 'E320000000001', document_type: 'E32' });
      expect(new Date(submission.sealed_at)).toEqual(rung.dto.offline?.issuedAt);
      expect(submission.verification_url).toContain('https://timbre.test/fc');
      expect(await schema.validate(rung.xml, ecfSchemaName('32'))).toEqual([]);

      // Its reprint is the ticket the till printed: same code, same signing time, same QR.
      const { fiscalStamp } = await till.withFiscalStamp(organizationId, await till.getSale(organizationId, rung.saleId));
      expect(fiscalStamp).toMatchObject({ securityCode: rung.securityCode, contingencyLegend: null });
      // Sent again because the answer was lost, it is the same sale.
      expect((await handOver(rung.dto)).id).toBe(rung.saleId);
      expect(await salesRecorded()).toBe(1);
    }));

  it('writes the e-CF the server writes for the same sale, for a consumer and for a taxpayer', () =>
    db.asTenant(organizationId, async () => {
      const device = await authorisedTill();
      const unsigned = (xml: string) => xml.replace(/<Signature[\s\S]*<\/Signature>/, '').replace(/<FechaHoraFirma>[^<]*<\/FechaHoraFirma>/, '');
      for (const buyer of [null, { customerName: 'Comprador «QA» SRL', customerTaxId: '101234563' }]) {
        sent = [];
        const sale = await till.processSale(organizationId, operator(CASHIER), {
          terminalId: TILL,
          items: [{ productId: haircut, price: 100, quantity: 1 }, { productId: shampoo, price: 13.25, quantity: 1 }],
          subtotal: 113.25, tax: 20.39, total: 133.64,
          payments: [{ method: 'cash', amount: 100 }, { method: 'card', amount: 50 }],
          ...buyer,
        } as ProcessSaleDto);
        await until(sale.id, 'ACCEPTED');
        const byTill = buildTillEcf(device.kit.profile as unknown as EcfOfflineProfile, {
          internalNumber: internalNumberOf(sale.id), fiscalNumber: sale.fiscalNumber as string, numberExpiresOn: sale.fiscalNumberExpiresAt ?? null, issuedAt: sale.createdAt,
          buyerTaxId: buyer?.customerTaxId ?? null, buyerName: buyer?.customerName ?? null,
          lines: sale.items.map((line) => ({ name: line.productName, quantity: line.quantity, price: line.price, taxRate: line.taxRate, tax: line.lineTax, isService: line.isService === true })),
          settlement: netTenders([{ method: 'cash', amount: 100 }, { method: 'card', amount: 50 }], 16.36),
        });
        expect(unsigned(byTill)).toBe(unsigned(sent[0]));
      }
    }));

  it('takes the document that credits a taxpayer, whoever hands it over', () =>
    db.asTenant(organizationId, async () => {
      const device = await authorisedTill();
      const rung = await ringOffline(device, { type: 'E31', buyer: { taxId: '101234563', name: 'Comprador SRL' }, payments: [{ method: 'card', amount: 149.27 }] });
      // The cashier who rang it has left: the document proves it was rung on that till, and by whom.
      const sale = await handOver(rung.dto, operator(OTHER_CASHIER));
      expect(sale).toMatchObject({
        fiscalDocumentType: 'E31',
        customerTaxId: '101234563',
        customerTaxIdType: 'RNC',
        customerTaxIdCountry: 'DO',
        cashierId: CASHIER,
        paymentMethod: 'card',
      });
      await until(rung.saleId, 'ACCEPTED');
      expect(sent).toEqual([rung.xml]);

      // On paper it is still for consumers only, and only the cashier's own shift is theirs to ring on.
      const paper = { ...rung.dto, offline: { fiscalNumber: 'B0200000001', issuedAt: new Date(Date.now() - HOUR) } } as ProcessSaleDto;
      await expect(handOver(paper)).rejects.toMatchObject({ messageKey: 'pos.offline_buyer_tax_id' });
      await expect(handOver(paper, operator(OTHER_CASHIER))).rejects.toMatchObject({ messageKey: 'pos.shift_belongs_to_another_cashier' });
    }));

  it('refuses a document that is not exactly its sale’s, or that the company did not sign', () =>
    db.asTenant(organizationId, async () => {
      const device = await authorisedTill();
      const rung = await ringOffline(device);
      const withDocument = (payload: string, over: Partial<ProcessSaleDto> = {}) =>
        ({ ...rung.dto, ...over, offline: { ...rung.dto.offline, document: { ...rung.dto.offline?.document, payload } } }) as ProcessSaleDto;
      const refused = async (dto: ProcessSaleDto, messageKey: string) => {
        await expect(handOver(dto)).rejects.toMatchObject({ messageKey });
        expect(await salesRecorded()).toBe(0);
      };

      // The sale says one thing and its document another, in what was paid, bought or how.
      await refused({ ...rung.dto, customerName: 'Otra persona' }, 'einvoicing.do.offline_document_differs');
      await refused({ ...rung.dto, payments: [{ method: 'card', amount: 149.27 }] }, 'einvoicing.do.offline_document_differs');
      const [first, ...others] = rung.dto.items;
      await refused({ ...rung.dto, items: [{ ...first, productName: 'Otra cosa' }, ...others] }, 'einvoicing.do.offline_document_differs');
      // The document altered after signing, or carrying something the profile does not put there.
      await refused(withDocument(rung.xml.replace('<MontoTotal>149.27', '<MontoTotal>149.28')), 'einvoicing.do.offline_document_differs');
      await refused(withDocument(rung.xml.replace('</X509Data>', '</X509Data><KeyName>x</KeyName>')), 'einvoicing.do.offline_document_differs');
      await refused(withDocument('no es un e-CF'), 'einvoicing.do.offline_document_certificate_differs');

      // Signed with a key that is not the company's, under its certificate or under another.
      const forged = (await webcrypto.subtle.generateKey(
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, false, ['sign', 'verify'],
      )) as webcrypto.CryptoKeyPair;
      const sale = {
        internalNumber: internalNumberOf(rung.saleId), fiscalNumber: 'E320000000001', numberExpiresOn: null, issuedAt: rung.dto.offline?.issuedAt as Date, buyerTaxId: null, buyerName: null,
        lines: rung.dto.items.map((item) => ({ name: item.productName as string, quantity: item.quantity, price: item.price, taxRate: 0.18, tax: percentageOf(roundAmount(item.price * item.quantity), 18), isService: item.isService === true })),
        settlement: [{ method: 'cash' as const, amount: 149.27 }],
      };
      const profile = device.kit.profile as unknown as EcfOfflineProfile;
      await refused(withDocument((await signTillEcf(profile, sale, signingKey(device.kit, forged.privateKey))).xml), 'einvoicing.do.offline_document_signature_invalid');
      // Another company's certificate, valid in itself.
      const stranger = vault.parsePkcs12(
        testSigningCertificate({ country: 'DO', taxId: uniqueTestTaxId('DO'), name: 'Distribuidora del Cibao SRL', password: 'virtex-pruebas' }),
        'virtex-pruebas',
      );
      const der = stranger.certificatePem.replace(/-----[^-]+-----|\s/g, '');
      await refused(
        withDocument((await signTillEcf(profile, sale, { ...signingKey(device.kit, forged.privateKey), certificate: der })).xml),
        'einvoicing.do.offline_document_certificate_differs',
      );

      // None of it spent the number: the real one is taken.
      expect(await handOver(rung.dto)).toMatchObject({ id: rung.saleId, fiscalNumber: 'E320000000001' });
    }));

  it('refuses one signed under an authorisation that was not this till’s, or had not begun or had ended', () =>
    db.asTenant(organizationId, async () => {
      const device = await authorisedTill();
      await openShift('CAJA-2');
      const other = await authorisedTill('CAJA-2');

      const rung = await ringOffline(device);
      const under = (over: Partial<NonNullable<ProcessSaleDto['offline']>>) => ({ ...rung.dto, offline: { ...rung.dto.offline, ...over } }) as ProcessSaleDto;
      const document = rung.dto.offline?.document as NonNullable<NonNullable<ProcessSaleDto['offline']>['document']>;
      await expect(handOver(under({ document: { ...document, leaseId: other.kit.leaseId } }))).rejects.toMatchObject({ messageKey: 'pos.offline_document.authorization_unknown' });
      await expect(handOver(under({ document: { ...document, leaseId: randomUUID() } }))).rejects.toMatchObject({ messageKey: 'pos.offline_document.authorization_unknown' });
      // An electronic number without its document, another device's, or a pre-printed one that was signed.
      await expect(handOver(under({ document: undefined }))).rejects.toMatchObject({ messageKey: 'pos.offline_number_not_reserved' });
      await expect(handOver(under({ fiscalNumber: other.numbers[0].fiscalNumber }))).rejects.toMatchObject({ messageKey: 'pos.offline_number_not_reserved' });
      await expect(handOver(under({ fiscalNumber: 'B0200000001' }))).rejects.toMatchObject({ messageKey: 'pos.offline_number_not_reserved' });

      await db.admin.query(`UPDATE pos_signing_leases SET issued_at = now() - interval '2 days', expires_at = now() - interval '2 hours' WHERE id = $1`, [device.kit.leaseId]);
      await expect(handOver(rung.dto)).rejects.toMatchObject({ messageKey: 'pos.offline_document.outside_authorization' });
      await db.admin.query(`UPDATE pos_signing_leases SET issued_at = now() - interval '30 minutes', expires_at = now() + interval '2 hours' WHERE id = $1`, [device.kit.leaseId]);
      await expect(handOver(rung.dto)).rejects.toMatchObject({ messageKey: 'pos.offline_document.outside_authorization' });
      expect(await salesRecorded()).toBe(0);
    }));

  it('never takes a sale for another: neither a second document on one number nor a second sale on one id', () =>
    db.asTenant(organizationId, async () => {
      const device = await authorisedTill();
      const rung = await ringOffline(device);
      await handOver(rung.dto);
      device.numbers.unshift({ fiscalNumber: 'E320000000001', documentType: 'E32', expiresOn: null, electronic: true });
      await expect(handOver((await ringOffline(device)).dto)).rejects.toMatchObject({ messageKey: 'pos.offline_number_used' });

      const next = await ringOffline(device);
      const taken = { ...next.dto, offline: { ...next.dto.offline, saleId: rung.saleId } } as ProcessSaleDto;
      await expect(handOver(taken)).rejects.toMatchObject({ messageKey: 'pos.offline_document.sale_already_recorded' });
      expect((await till.getSale(organizationId, rung.saleId)).fiscalNumber).toBe('E320000000001');
    }));

  it('takes one signed after the device was revoked, since it could not know, and leaves it on record', () =>
    db.asTenant(organizationId, async () => {
      const device = await authorisedTill();
      await devices.revoke(organizationId, CASHIER, device.id, 'Se cambió el equipo');
      await db.admin.query(`UPDATE pos_signing_devices SET revoked_at = now() - interval '90 minutes' WHERE id = $1`, [device.id]);
      audited = [];
      const rung = await ringOffline(device);
      await handOver(rung.dto);
      await until(rung.saleId, 'ACCEPTED');
      expect(audited).toEqual([
        expect.objectContaining({ entity: 'pos_signing_devices', entityId: device.id, after: expect.objectContaining({ event: 'document-signed-after-revocation', document: 'E320000000001' }) }),
      ]);
    }));

  it('keeps on the books a sale the books would not have allowed: no stock, product withdrawn, another rate, shift closed', () =>
    db.asTenant(organizationId, async () => {
      const device = await authorisedTill();
      const rung = await ringOffline(device, { lines: [{ productId: shampoo, name: 'Champú «Brisa» & sal', price: 13.25, quantity: 5, isService: false }], payments: [{ method: 'cash', amount: 78.18 }] });
      await db.admin.query(`UPDATE products SET status = 'Inactive', tax_rate = 0.16 WHERE id = $1`, [shampoo]);
      // A supervisor cashed the shift up from the office, and the till opened another one afterwards.
      const [shift] = await db.admin.query(`SELECT id FROM pos_shifts WHERE organization_id = $1`, [organizationId]);
      const closed = await till.closeShift(organizationId, shift.id, { closingBalance: 578.18, closingNotes: 'Sobra una venta sin registrar' } as never, operator(CASHIER));
      expect(closed).toMatchObject({ expectedBalance: 500, closingVariance: 78.18 });
      await openShift(TILL, '10 minutes');

      const sale = await handOver(rung.dto);
      expect(sale).toMatchObject({ shiftId: shift.id, tax: 11.93, total: 78.18, items: [expect.objectContaining({ taxRate: 0.18, quantity: 5 })] });
      expect(await onShelf()).toBe(-3);
      expect(await db.admin.getRepository(PosShift).findOneByOrFail({ id: shift.id })).toMatchObject({
        status: 'CLOSED', closingBalance: 578.18, expectedBalance: 578.18, closingVariance: 0, salesCount: 1, closingNotes: 'Sobra una venta sin registrar',
      });
      await until(rung.saleId, 'ACCEPTED');
    }));

  it('tells a purchase recorded twice, and refuses the second when it has not been yet', () =>
    db.asTenant(organizationId, async () => {
      const device = await authorisedTill();
      // The till never heard back from the first attempt, which had been carried out.
      const attemptKey = randomUUID();
      const online = {
        terminalId: TILL, items: [{ productId: haircut, price: 100, quantity: 1 }], subtotal: 100, tax: 18, total: 118, payments: [{ method: 'cash', amount: 118 }],
      } as ProcessSaleDto;
      const lost = await till.processSale(organizationId, operator(CASHIER), online, attemptKey);
      const haircutOnly = { lines: [{ productId: haircut, name: 'Corte de cabello', price: 100, quantity: 1, isService: true }], payments: [{ method: 'cash' as const, amount: 118 }] };
      const rung = await ringOffline(device, { ...haircutOnly, attemptKey });
      await handOver(rung.dto);

      expect(await documents.duplicates(organizationId, TILL)).toEqual([
        { offline: { id: rung.saleId, fiscalNumber: 'E320000000001' }, online: { id: lost.id, fiscalNumber: lost.fiscalNumber, total: 118, createdAt: expect.any(String) } },
      ]);
      expect(await documents.duplicates(organizationId, 'CAJA-2')).toEqual([]);
      await until(lost.id, 'ACCEPTED');
      await returns.returnSale(
        organizationId, lost.id, { terminalId: TILL, reason: 'Venta registrada dos veces', refundMethod: 'cash', lines: [{ lineIndex: 0, quantity: 1 }] } as never, operator(CASHIER),
      );
      expect(await documents.duplicates(organizationId, TILL)).toEqual([]);

      // This time the attempt was still on its way when the offline sale was handed over.
      const lateKey = randomUUID();
      const second = await ringOffline(device, { ...haircutOnly, attemptKey: lateKey });
      await handOver(second.dto);
      const recorded = await salesRecorded();
      await expect(till.processSale(organizationId, operator(CASHIER), online, lateKey)).rejects.toMatchObject({ messageKey: 'pos.sale_rung_offline' });
      expect(await salesRecorded()).toBe(recorded);
    }));

  it('owes it to the DGII from when it was issued, with seventy-two hours from when the till was back', () =>
    db.asTenant(organizationId, async () => {
      const device = await authorisedTill();
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (release = resolve));
      answer = async () => {
        await held;
        return { status: 'ACCEPTED', messages: [], trackingId: randomUUID() };
      };
      const rung = await ringOffline(device);
      const sale = await handOver(rung.dto);
      const { fiscalStamp } = await till.withFiscalStamp(organizationId, sale);
      expect(fiscalStamp).toMatchObject({ securityCode: rung.securityCode, contingencyLegend: expect.any(String) });

      const { created_at: receivedAt } = await submissionOf(rung.saleId);
      const { documents: owed } = await authority.status(organizationId, 'DO');
      expect(owed).toMatchObject({ waiting: 1, owedFromOutage: 1, termHours: 72, overdue: false });
      expect(owed.oldestOwedSince).toEqual(rung.dto.offline?.issuedAt);
      expect(owed.deadline).toEqual(new Date(new Date(receivedAt).getTime() + 72 * HOUR));

      release();
      await until(rung.saleId, 'ACCEPTED');
      expect((await authority.status(organizationId, 'DO')).documents).toMatchObject({ waiting: 0, owedFromOutage: 0, deadline: null });
    }));
});
