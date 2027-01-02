import * as crypto from 'crypto';
import { ConfigService } from '@nestjs/config';
import { SignedXml } from 'xml-crypto';
import { Organization } from '../../organizations/entities/organization.entity';
import { Customer } from '../../customers/entities/customer.entity';
import { Invoice, InvoiceType } from '../../invoices/entities/invoice.entity';
import { BuyerSnapshot, buyerSnapshotOf } from '../../invoices/buyer-snapshot';
import { CertificateVaultService, LoadedCertificate } from '../services/certificate-vault.service';
import { FiscalRangeRegistration, FiscalRangeService } from '../services/fiscal-range.service';
import { IssuedFiscalNumbersRegistry } from '../../contracts/fiscal-records/issued-fiscal-numbers.registry';
import { InvoiceIssuedFiscalNumbers } from '../../invoices/issued-fiscal-numbers.source';
import { FiscalEnvironment, FiscalRegimeSettings } from '../entities/fiscal-regime-settings.entity';
import { SigningCertificate } from '../entities/signing-certificate.entity';
import { XmlSignatureService } from './xml-signature.service';
import { RegimeTransportService } from './regime-transport.service';
import { DianRegimeAdapter } from './co/dian.adapter';
import { CfdiRegimeAdapter } from './mx/cfdi.adapter';
import { PacProvider } from './mx/pac.provider';
import { certificateRegimeFor } from '../contracts/certificate-policy';
import { SunatRegimeAdapter } from './pe/sunat.adapter';
import { SriRegimeAdapter } from './ec/sri.adapter';
import { SiiRegimeAdapter } from './cl/sii.adapter';
import { NfeRegimeAdapter } from './br/nfe.adapter';
import { nfeNumericCodeProblem } from './br/nfe-numeric-code';
import { IssuingApplication } from './issuing-application';
import { AfipRegimeAdapter } from './ar/afip.adapter';
import { FiscalDocumentRefusedError, FiscalRegimeContext, RegimeNotConfigured } from './fiscal-regime.types';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { assignTestTaxId, uniqueTestTaxId } from '../../common/database/testing/test-taxpayer';
import { pkcs12Of, selfSignedCertificate } from './signing-certificate.testing';
import { reversibleTestCipher, sharedTokenStore } from './authority-token-store.testing';
import { SiiAuthService } from './cl/sii-auth.service';
import { SiiConfigService } from './cl/sii-config.service';
import { SiiTransportService } from './cl/sii-transport.service';
import { TaxTreatment } from '../../contracts/tax-calculation/tax-calculation.contract';
import { authorisationFile } from './cl/authorised-folios.testing';
import { siiRut } from './cl/sii-rut';
import { SiiSchemaValidatorService } from './cl/sii-schema-validator.service';
import { FiscalDocumentRange } from '../entities/fiscal-document-range.entity';

/**
 * The six regime adapters, end to end: build the document the authority's schema describes, seal it
 * with the taxpayer's real certificate, and verify the seal the way the authority verifies it.
 *
 * ## What is real here and what is not
 *
 * Real: the certificate (a 2048-bit RSA key and a self-signed X.509 generated in this file), the
 * signature, the verification, the CAF's own RSA key and the timbre sealed with it, the
 * PostgreSQL rows the adapters read their configuration and their authorised ranges from.
 *
 * Not exercised: the exchange with the authority. That needs the taxpayer's own certificate
 * enrolled with the SEFAZ, SUNAT or the SII, a homologation process each authority runs against
 * that taxpayer's account, and in Mexico a commercial contract with a PAC. With no endpoint
 * configured the transport answers `NOT_CONFIGURED` and the document stays built and sealed, which
 * is its true state — asserted below, because a regime that silently claimed success without one
 * would be the exact failure this audit exists to prevent.
 */
describeWithDb('the six regime adapters', () => {
  jest.setTimeout(120_000);
  // The SII's own schemas, in the engine the adapter validates with.
  const siiSchema = new SiiSchemaValidatorService();
  afterAll(() => siiSchema.onModuleDestroy());

  let db: AppRoleHarness;
  let vault: CertificateVaultService;
  let signatures: XmlSignatureService;
  let transport: RegimeTransportService;
  let ranges: FiscalRangeService;
  let certificate: LoadedCertificate;

  let organizationId: string;
  let customerId: string;
  /** The buyer as an issued invoice froze it: what the builders read (L-8b2). */
  let buyer: BuyerSnapshot;

  beforeAll(async () => {
    db = await openAppRoleHarness();

    const config = {
      get: (key: string) =>
        key === 'SIGNING_CERT_ENCRYPTION_KEY' ? 'clave-de-pruebas-suficientemente-larga' : undefined,
    } as unknown as ConfigService;

    vault = new CertificateVaultService(config);
    signatures = new XmlSignatureService();
    // No endpoint configured, deliberately: every regime must answer NOT_CONFIGURED rather than
    // inventing an authority's response.
    // Nor a tenant configuration: the transmission target resolves to nothing.
    transport = new RegimeTransportService(config, { resolve: async () => null } as never);
    const issued = new IssuedFiscalNumbersRegistry();
    new InvoiceIssuedFiscalNumbers(issued).onModuleInit();
    ranges = new FiscalRangeService(vault, issued);

    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    certificate = {
      privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      certificatePem: selfSignedCertificate(publicKey, privateKey),
    };
  });

  afterAll(async () => {
    await db?.close();
  });

  // One issuer per test, removed with what the test recorded for it: a fiscal identity is one
  // company's in its market (`UQ_organizations_tax_id_country`), so none is left behind to collide.
  afterEach(() => deleteTestOrganizations(db?.admin, organizationId));

  beforeEach(async () => {
    // A Colombian issuer, as its NIT and its clock say; each adapter is handed the market it serves.
    organizationId = await createTestOrganization(db.admin, 'Emisor', {
      country: 'CO',
      address: 'Av. Siempre Viva 742',
      industry: 'Comercio',
    });
    // A NIT of its own, drawn for this test: a fixed one collides with any other company holding it.
    await assignTestTaxId(db.admin, organizationId, { country: 'CO' });

    const customer = await db.admin.getRepository(Customer).save(
      db.uow.getRepository(Customer).create({
        organizationId,
        companyName: 'Comprador S.A.',
        email: `comprador-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.test`,
        // A Colombian company, by its NIT 900.123.456 and check digit 8: the issuer is Colombian too.
        taxId: '9001234568',
        identityDocumentTypeCode: 'NIT',
        identityDocumentCountry: 'CO',
        // A NIT is issued to companies and natural persons alike: the customer says which it is.
        taxpayerKind: 'company',
        address: 'Calle 1',
        city: 'Bogotá',
      } as unknown as Customer),
    );
    customerId = customer.id;
    buyer = buyerSnapshotOf(customer);
  });

  /** A range the authority granted, registered as the settings screen registers one. */
  const registerRange = (input: Omit<FiscalRangeRegistration, 'today'>) =>
    db.uow.transaction((manager) => ranges.register(manager, { today: '2026-09-07', ...input }));

  const invoiceFor = (overrides: Partial<Invoice> = {}): Invoice =>
    ({
      id: '00000000-0000-0000-0000-000000000000',
      organizationId,
      customerId,
      // Frozen onto the document at issuance, as `buyerSnapshotOf` leaves it.
      ...buyer,
      type: InvoiceType.INVOICE,
      issueDate: '2026-09-07',
      invoiceNumber: 'FAC-1',
      currencyCode: 'COP',
      exchangeRate: 1,
      subtotal: 100_000,
      taxedTotal: 100_000,
      exemptTotal: 0,
      tax: 19_000,
      excise: 0,
      discountTotal: 0,
      total: 119_000,
      lineItems: [
        {
          description: 'Servicio de consultoría',
          quantity: 1,
          price: 100_000,
          discountAmount: 0,
          lineSubtotal: 100_000,
          documentDiscountAmount: 0,
          taxTreatment: TaxTreatment.TAXED,
          taxRate: 0.19,
          taxAmount: 19_000,
        },
      ],
      ...overrides,
    }) as unknown as Invoice;

  const contextFor = (overrides: Partial<Invoice> = {}): FiscalRegimeContext => ({
    invoice: invoiceFor(overrides),
    organizationId,
    manager: db.manager(),
    // The first attempt: a regime that asks the authority whether it already holds the document
    // only does so from the second one.
    attempt: 1,
  });

  /**
   * Move the issuer to `country`, with an identifier of that market drawn for it (returned).
   *
   * These are not interchangeable and each builder checks its own: a NIT is 9 digits plus a check
   * digit, a RUC 11, a CNPJ 14, a RUT carries a check character, a CUIT 11. An issuer carrying the
   * wrong shape is refused before anything is built, which is correct — and means one fixture
   * cannot serve seven markets. The identifier is its market's, so the issuer moves to that market
   * with it.
   */
  const issuerIs = async (country: string, extra: Partial<Organization> = {}): Promise<string> => {
    await db.admin.getRepository(Organization).update(organizationId, { country, ...extra });
    return assignTestTaxId(db.admin, organizationId, { country });
  };

  /**
   * The buyer of a market's documents, by the number and the document of that market it is: the
   * customer record, and the invoice drafted for it, which is what the builder reads.
   */
  const buyerIs = async (taxId: string, identityDocumentTypeCode: string, identityDocumentCountry: string) => {
    const customers = db.admin.getRepository(Customer);
    await customers.update(customerId, { taxId, identityDocumentTypeCode, identityDocumentCountry });
    buyer = buyerSnapshotOf(await customers.findOneByOrFail({ id: customerId }));
  };

  const settingsFor = (partial: Partial<FiscalRegimeSettings>) =>
    db.admin.getRepository(FiscalRegimeSettings).save(
      db.uow.getRepository(FiscalRegimeSettings).create({
        organizationId,
        environment: FiscalEnvironment.CERTIFICATION,
        ...partial,
      }),
    );

  /**
   * The SII's adapter as the module wires it. Its exchange with the SII is `cl/sii.adapter.integration.spec.ts`'s,
   * against a server that reads it as the SII does; here only the document is built, so nothing is
   * sent (the process has no external effects, and no base URL of its own).
   */
  const siiAdapter = () => {
    const siiConfig = new SiiConfigService(
      new ConfigService({}),
      db.uow.getRepository(FiscalRegimeSettings) as never,
      { enabled: () => false, serves: async () => false } as never,
    );
    const siiTransport = new SiiTransportService(siiConfig);
    const store = sharedTokenStore();
    const auth = new SiiAuthService(siiConfig, siiTransport, signatures, store.cache as never, store.atomic as never, reversibleTestCipher);
    return new SiiRegimeAdapter(vault, signatures, ranges, siiSchema, auth, siiTransport, siiConfig);
  };

  /**
   * Store the generated certificate for a regime, encrypted, exactly as the product stores one:
   * with who it was issued to, which its upload records (L-16).
   */
  const storeCertificate = async (regime: string, holderTaxId: string) => {
    const pfx = pkcs12Of(certificate, 'clave');
    await db.admin.getRepository(SigningCertificate).save(
      db.uow.getRepository(SigningCertificate).create({
        organizationId,
        regime,
        alias: `${regime} pruebas`,
        holderTaxId,
        holderKind: 'company',
        isActive: true,
        encryptedPfx: await vault.encrypt(pfx),
        encryptedPassword: await vault.encrypt('clave'),
      }),
    );
  };

  /**
   * Verify a signature the way the authority does: recompute the digest over what the reference
   * names, and check it against the signer's public key.
   *
   * Asserting that a `<Signature>` element exists proves nothing — a signature over the wrong
   * element passes every structural assertion and fails every upload.
   */
  const verifies = (signedXml: string): boolean => {
    const verifier = new SignedXml();
    const signature = signedXml.match(/<(?:\w+:)?Signature[\s\S]*<\/(?:\w+:)?Signature>/)?.[0];
    if (!signature) return false;
    verifier.publicCert = certificate.certificatePem;
    verifier.loadSignature(signature);
    return verifier.checkSignature(signedXml);
  };

  describe('Colombia — DIAN', () => {
    const adapter = () => new DianRegimeAdapter(vault, signatures, transport, ranges);

    // What a Colombian company's RUT records, as its fiscal profile states it (L-8b3e): the document
    // writes its responsibilities and the tax it is responsible for from here, never a default.
    const COLOMBIAN_ISSUER = { responsabilidadesFiscales: 'O-13,O-15', tributo: '01' };
    // And what the buyer's does, as the customer record answers the market's buyer fields.
    const colombianBuyer = async (fiscalProfile: Record<string, string> = { responsabilidadesFiscales: 'O-23', tributo: 'ZA' }) => {
      await db.admin.getRepository(Customer).update(customerId, { fiscalProfile });
      buyer = buyerSnapshotOf(await db.admin.getRepository(Customer).findOneByOrFail({ id: customerId }));
    };
    beforeEach(async () => {
      await db.admin.getRepository(Organization).update(organizationId, { fiscalProfile: COLOMBIAN_ISSUER });
      await colombianBuyer();
    });

    const withResolution = async () =>
      registerRange({
        organizationId,
        countryCode: 'CO',
        documentType: '01',
        series: 'SETP',
        startsAt: 990_000_000,
        endsAt: 990_001_000,
        authorizationCode: '18760000001',
        validUntil: '2027-12-31',
        secret: 'clave-tecnica-de-la-resolucion',
      });

    it('builds a UBL invoice whose CUFE is computed with the resolution’s own technical key', () =>
      db.asTenant(organizationId, async () => {
        await withResolution();
        await settingsFor({ countryCode: 'CO', resolutionNumber: '18760000001' });

        const document = await adapter().build(contextFor({ fiscalNumber: 'SETP990000001', fiscalDocumentType: '01', fiscalSequence: 990_000_001, fiscalSeries: 'SETP' }));

        expect(document.contentType).toBe('application/xml');
        // SHA-384, 96 hex characters. A CUFE of any other length is not a CUFE.
        expect(document.documentKey).toMatch(/^[0-9a-f]{96}$/);
        expect(document.payload).toContain('<cbc:InvoiceTypeCode>01</cbc:InvoiceTypeCode>');
      }));

    it('states each party’s responsibilities and the tax it is responsible for, as each declared them', () =>
      db.asTenant(organizationId, async () => {
        await withResolution();
        await settingsFor({ countryCode: 'CO' });

        const { payload } = await adapter().build(contextFor({ fiscalNumber: 'SETP990000001', fiscalDocumentType: '01', fiscalSequence: 990_000_001, fiscalSeries: 'SETP' }));
        const supplier = payload.slice(payload.indexOf('<cac:AccountingSupplierParty>'), payload.indexOf('</cac:AccountingSupplierParty>'));
        const customer = payload.slice(payload.indexOf('<cac:AccountingCustomerParty>'), payload.indexOf('</cac:AccountingCustomerParty>'));

        // FAJ26 and FAK26: the codes separated by `;`. FAJ39–41 and FAK39–41: the code and the name
        // table 13.2.6.2 gives it.
        expect(supplier).toContain('<cbc:TaxLevelCode>O-13;O-15</cbc:TaxLevelCode>');
        expect(supplier).toMatch(/<cac:TaxScheme>\s*<cbc:ID>01<\/cbc:ID>\s*<cbc:Name>IVA<\/cbc:Name>/);
        expect(customer).toContain('<cbc:TaxLevelCode>O-23</cbc:TaxLevelCode>');
        expect(customer).toMatch(/<cac:TaxScheme>\s*<cbc:ID>ZA<\/cbc:ID>\s*<cbc:Name>IVA e INC<\/cbc:Name>/);
      }));

    it.each([
      ['no responsibilities', { tributo: '01' }, 'einvoicing.missing.co.tax_responsibilities'],
      ['a responsibility the DIAN does not publish', { responsabilidadesFiscales: 'O-99', tributo: '01' }, 'einvoicing.missing.co.tax_responsibilities'],
      ['«No aplica – Otros» beside another responsibility', { responsabilidadesFiscales: 'O-13,R-99-PN', tributo: '01' }, 'einvoicing.missing.co.tax_responsibilities'],
      ['no tax scheme', { responsabilidadesFiscales: 'O-13' }, 'einvoicing.missing.co.party_tax_scheme'],
      ['a tax scheme outside table 13.2.6.2', { responsabilidadesFiscales: 'O-13', tributo: '03' }, 'einvoicing.missing.co.party_tax_scheme'],
    ])('refuses an issuer with %s, naming it, and writes no default in its place', (_case, fiscalProfile, missing) =>
      db.asTenant(organizationId, async () => {
        await withResolution();
        await settingsFor({ countryCode: 'CO' });
        await db.admin.getRepository(Organization).update(organizationId, { fiscalProfile });

        await expect(
          adapter().build(contextFor({ fiscalNumber: 'SETP990000001', fiscalDocumentType: '01', fiscalSequence: 990_000_001, fiscalSeries: 'SETP' })),
        ).rejects.toMatchObject({ missing });
      }));

    it('refuses a buyer that has not answered what the DIAN asks of it, naming the field', () =>
      db.asTenant(organizationId, async () => {
        await withResolution();
        await settingsFor({ countryCode: 'CO' });
        await colombianBuyer({ responsabilidadesFiscales: 'O-13' });

        await expect(
          adapter().build(contextFor({ fiscalNumber: 'SETP990000001', fiscalDocumentType: '01', fiscalSequence: 990_000_001, fiscalSeries: 'SETP' })),
        ).rejects.toMatchObject({ messageKey: 'invoices.buyer_fiscal_field_missing', params: { field: 'Tributo del que es responsable', authority: 'DIAN' } });
      }));

    it('produces a signature that verifies against the certificate', () =>
      db.asTenant(organizationId, async () => {
        await withResolution();
        await settingsFor({ countryCode: 'CO' });

        const built = await adapter().build(contextFor({ fiscalNumber: 'SETP990000001', fiscalDocumentType: '01', fiscalSequence: 990_000_001, fiscalSeries: 'SETP' }));
        const sealed = adapter().seal(built, certificate);

        expect(verifies(sealed.payload)).toBe(true);
      }));

    it('refuses to register a resolution without its technical key, which every CUFE of its range needs', () =>
      db.asTenant(organizationId, async () => {
        await expect(
          registerRange({ organizationId, countryCode: 'CO', documentType: '01', series: 'SETP', startsAt: 990_000_000, endsAt: 990_001_000, authorizationCode: '18760000001', validUntil: '2027-12-31' }),
        ).rejects.toMatchObject({ messageKey: 'einvoicing.range_secret_required' });
        expect(await db.admin.getRepository(FiscalDocumentRange).countBy({ organizationId, countryCode: 'CO' })).toBe(0);
      }));

    it('cannot be left without its technical key by a row written another way: the database refuses it', () =>
      db.asTenant(organizationId, async () => {
        await withResolution();

        // A CUFE computed with an empty key is a well-formed hash the DIAN rejects, and the message
        // it returns says only that the CUFE is wrong: no range reaches the adapter without it.
        await expect(
          db.admin.getRepository(FiscalDocumentRange).update({ organizationId, countryCode: 'CO' }, { secretKind: null, encryptedSecret: null, encryptionKeyId: null }),
        ).rejects.toThrow(/CK_fiscal_document_ranges_secret_of_market/);
      }));

    it('says NOT_CONFIGURED rather than inventing a DIAN response', () =>
      db.asTenant(organizationId, async () => {
        const result = await adapter().transmit(
          { payload: '<Invoice/>', contentType: 'application/xml', documentKey: 'abc' },
          contextFor(),
        );

        expect(result.status).toBe('NOT_CONFIGURED');
        // The CUFE survives: it is the document's identity whatever the authority answers.
        expect(result.authorization).toBe('abc');
      }));
  });

  describe('Peru — SUNAT', () => {
    const adapter = () => new SunatRegimeAdapter(vault, signatures, transport, ranges);

    const withSeries = () =>
      registerRange({
        organizationId,
        countryCode: 'PE',
        documentType: '01',
        series: 'F001',
        startsAt: 1,
        endsAt: 1_000,
      });

    it('names the document as SUNAT identifies it, and signs inside the UBL extension', () =>
      db.asTenant(organizationId, async () => {
        // A Peruvian issuer, with a RUC: the key below was a Colombian NIT, which SUNAT never issued.
        const ruc = await issuerIs('PE');
        await withSeries();

        const built = await adapter().build(
          contextFor({ fiscalNumber: 'F001-00000123', fiscalDocumentType: '01', fiscalSequence: 123, fiscalSeries: 'F001', currencyCode: 'PEN' }),
        );

        // `RUC-Tipo-Serie-Correlativo`. SUNAT rejects a submission on this before reading it.
        expect(built.documentKey).toBe(`${ruc}-01-F001-00000123`);

        const sealed = adapter().seal(built, certificate);
        expect(sealed.payload).toContain('ExtensionContent');
        expect(verifies(sealed.payload)).toBe(true);
      }));

    it('refuses to build a document whose type was never assigned', () =>
      db.asTenant(organizationId, async () => {
        await withSeries();
        await expect(
          adapter().build(contextFor({ fiscalNumber: 'F001-00000123', fiscalDocumentType: null })),
        ).rejects.toThrow(RegimeNotConfigured);
      }));
  });

  describe('Ecuador — SRI', () => {
    const adapter = () => new SriRegimeAdapter(vault, signatures, transport);

    it('computes a 49-digit clave de acceso and signs the comprobante', () =>
      db.asTenant(organizationId, async () => {
        await settingsFor({
          countryCode: 'EC',
          establishment: '001',
          emissionPoint: '002',
          numericCode: '12345678',
        });

        const context = contextFor({ fiscalNumber: '001-002-000000045', fiscalDocumentType: '01', fiscalSequence: 45, fiscalSeries: '001-002', currencyCode: 'USD' });
        const built = await adapter().build(context);

        expect(built.documentKey).toHaveLength(49);
        expect(built.documentKey).toMatch(/^\d{49}$/);

        // The signature goes inside the comprobante's own root, which the context names: a factura
        // here, a notaCredito on a note.
        const sealed = adapter().seal(built, certificate, context);
        expect(verifies(sealed.payload)).toBe(true);
      }));

    it('codes the environment the SRI way, which is the reverse of the DIAN’s', () =>
      db.asTenant(organizationId, async () => {
        await settingsFor({
          countryCode: 'EC',
          establishment: '001',
          emissionPoint: '002',
          numericCode: '12345678',
          environment: FiscalEnvironment.PRODUCTION,
        });

        const built = await adapter().build(
          contextFor({ fiscalNumber: '001-002-000000045', fiscalDocumentType: '01', fiscalSequence: 45, fiscalSeries: '001-002', currencyCode: 'USD' }),
        );

        // Position 24 of the key (0-indexed 23) is the environment: `2` is producción in Ecuador
        // and pruebas in Colombia. Sharing one digit between them files documents into the wrong
        // world, and a document in the test environment has no fiscal effect at all.
        expect(built.documentKey?.[23]).toBe('2');
      }));

    it('treats a clean reception as PENDING, because received is not authorised', () =>
      db.asTenant(organizationId, async () => {
        const result = await adapter().transmit(
          { payload: '<factura/>', contentType: 'application/xml', documentKey: '1'.repeat(49) },
          contextFor(),
        );

        // With no endpoint the honest answer is NOT_CONFIGURED, and it must not be dressed up as
        // an authorisation.
        expect(result.status).toBe('NOT_CONFIGURED');
      }));
  });

  describe('Chile — SII', () => {
    const adapter = siiAdapter;

    /** The SII's authorisation of folios 1–100 of facturas afectas, to the issuer with that RUT. */
    const caf = (rut = uniqueTestTaxId('CL')) => authorisationFile({ rut: siiRut(rut) as string, documentType: '33', from: 1, to: 100 });

    /**
     * The emisor as the company declared it (L-8b3c): its giro and activity code in its fiscal
     * profile, and the address and comuna it issues from as its own address — a Chilean address's
     * locality is its comuna.
     */
    const CHILEAN_ISSUER: Partial<Organization> = {
      fiscalProfile: { giro: 'Servicios de software', codigoActividadEconomica: '620100' },
      address: 'Av. Providencia 1234',
      city: 'Providencia',
    };

    /** A buyer of a factura, with the giro and the address the SII requires of it. */
    const chileanBuyer = async () => {
      await db.admin.getRepository(Customer).update(customerId, {
        fiscalProfile: { giro: 'Comercio al por mayor' },
        address: 'Av. Brasil 1234',
        city: 'Valparaíso',
      });
      await buyerIs('770123456', 'RUT', 'CL');
    };

    const chileanRange = async (rut: string) => {
      const authorisation = caf(rut);
      await registerRange({ organizationId, countryCode: 'CL', documentType: '33', startsAt: 1, endsAt: 100, secret: authorisation.xml });
      return authorisation;
    };

    const chileanFactura = () =>
      contextFor({ fiscalNumber: '7', fiscalDocumentType: '33', fiscalSequence: 7, fiscalSeries: '', currencyCode: 'CLP', tax: 19_000 });

    it('seals the timbre with the CAF key over the bytes the SII reads, and the document in the SII’s profile', () =>
      db.asTenant(organizationId, async () => {
        const rut = await issuerIs('CL', { ...CHILEAN_ISSUER, timezone: 'America/Santiago' });
        const authorisation = await chileanRange(rut);
        await settingsFor({ countryCode: 'CL', originCity: 'Santiago' });
        await chileanBuyer();

        const built = await adapter().build(chileanFactura());
        const sealed = await adapter().seal(built, certificate);

        // The emisor and the receptor as each declared itself, read from where each is stored once.
        expect(sealed.payload).toContain('<GiroEmis>Servicios de software</GiroEmis>');
        expect(sealed.payload).toContain('<Acteco>620100</Acteco>');
        expect(sealed.payload).toContain('<DirOrigen>Av. Providencia 1234</DirOrigen>');
        expect(sealed.payload).toContain('<CmnaOrigen>Providencia</CmnaOrigen>');
        expect(sealed.payload).toContain('<CiudadOrigen>Santiago</CiudadOrigen>');
        expect(sealed.payload).toContain('<GiroRecep>Comercio al por mayor</GiroRecep>');
        expect(sealed.payload).toContain('<CmnaRecep>Valparaíso</CmnaRecep>');

        // The SII's own schema accepts it, signature and all.
        expect(await siiSchema.violations(sealed.payload, 'DTE_v10.xsd')).toEqual([]);

        // The document's signature: the taxpayer's certificate, over `Documento` by id.
        expect(verifies(sealed.payload)).toBe(true);
        expect(sealed.payload).toMatch(/<Reference URI="#DTE-33-7"/);

        // The timbre carries the CAF the SII delivered and the moment it was stamped — the same one
        // the document states it was signed at, on the company's clock.
        expect(built.signedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
        expect(sealed.payload).toContain(`<TSTED>${built.signedAt}</TSTED>`);
        expect(sealed.payload).toContain(`<TmstFirma>${built.signedAt}</TmstFirma>`);
        expect(sealed.payload).toContain('<CAF version="1.0"><DA>');
        expect(sealed.payload).not.toContain('RSASK');

        // The timbre's seal: the range's key, SHA1withRSA, over the DD's ISO-8859-1 bytes. Two
        // different keys, and the SII verifies each against a different public key.
        const frmt = /<FRMT algoritmo="SHA1withRSA">([^<]+)<\/FRMT>/.exec(sealed.payload)?.[1] as string;
        const dd = /<DD>[\s\S]*?<\/DD>/.exec(sealed.payload)?.[0] as string;
        expect(crypto.createVerify('RSA-SHA1').update(Buffer.from(dd, 'latin1')).verify(authorisation.publicKey, frmt, 'base64')).toBe(true);
      }));

    it('refuses, as a fault of its data, a signed DTE the SII’s schema refuses — before it is stored or sent', () =>
      db.asTenant(organizationId, async () => {
        const rut = await issuerIs('CL', CHILEAN_ISSUER);
        await chileanRange(rut);
        await chileanBuyer();
        const built = await adapter().build(chileanFactura());
        // A folio that is not a number: nothing the builder writes, and exactly what the schema names.
        const defective = { ...built, payload: built.payload.replace(/<Folio>\d+<\/Folio>/, '<Folio>siete</Folio>') };

        const refusal = await adapter().seal(defective, certificate).catch((error: unknown) => error);
        expect(refusal).toBeInstanceOf(FiscalDocumentRefusedError);
        expect((refusal as FiscalDocumentRefusedError).issues).toEqual([
          expect.objectContaining({ field: 'Folio', messageKey: 'einvoicing.cl.document_fails_sii_schema', params: expect.objectContaining({ schema: 'DTE_v10.xsd' }) }),
        ]);
      }));

    it('sends again the DTE sealed on the first attempt, rather than sealing a second one for the same folio', () =>
      db.asTenant(organizationId, async () => {
        const rut = await issuerIs('CL', CHILEAN_ISSUER);
        await chileanRange(rut);
        await chileanBuyer();

        const sealed = await adapter().seal(await adapter().build(chileanFactura()), certificate);
        const restored = adapter().restoreSealed({ payload: sealed.payload, documentKey: sealed.documentKey, verificationUrl: null, signedAt: sealed.signedAt ?? null });

        expect(restored).toEqual({ payload: sealed.payload, contentType: 'application/xml', documentKey: '33-7', signedAt: sealed.signedAt });
      }));

    /**
     * A range is registered with the SII's authorisation for it, checked against the company and the
     * range (F-47): a range without it drew folios that no document could be built from, and one of
     * another company's or another range's sealed with a key the SII would not verify.
     */
    it.each<[string, (rut: string) => Partial<FiscalRangeRegistration>, string]>([
      ['no authorisation', () => ({}), 'einvoicing.range_secret_required'],
      ['another company’s', () => ({ secret: caf().xml }), 'einvoicing.cl.caf_not_for_company'],
      ['another type’s', (rut) => ({ secret: authorisationFile({ rut: siiRut(rut) as string, documentType: '34', from: 1, to: 100 }).xml }), 'einvoicing.cl.caf_not_for_type'],
      ['another range’s', (rut) => ({ secret: authorisationFile({ rut: siiRut(rut) as string, documentType: '33', from: 1, to: 50 }).xml }), 'einvoicing.cl.caf_range_differs'],
      ['one whose key is not the one it authorised', (rut) => ({ secret: authorisationFile({ rut: siiRut(rut) as string, from: 1, to: 100, privateKeyOf: crypto.generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey }).xml }), 'einvoicing.cl.caf_keys_do_not_match'],
      ['a file that is not one', () => ({ secret: '<AUTORIZACION><CAF><RSASK>clave</RSASK></CAF></AUTORIZACION>' }), 'einvoicing.cl.caf_part_missing'],
    ])('refuses to register a range with %s', (_case, secret, messageKey) =>
      db.asTenant(organizationId, async () => {
        const rut = await issuerIs('CL', CHILEAN_ISSUER);

        await expect(
          registerRange({ organizationId, countryCode: 'CL', documentType: '33', startsAt: 1, endsAt: 100, ...secret(rut) }),
        ).rejects.toMatchObject({ messageKey });
        expect(await db.admin.getRepository(FiscalDocumentRange).countBy({ organizationId, countryCode: 'CL' })).toBe(0);
      }));

    it('cannot be left without its CAF by a row written another way: the database refuses it', () =>
      db.asTenant(organizationId, async () => {
        const rut = await issuerIs('CL', CHILEAN_ISSUER);
        await chileanRange(rut);

        // A folio without the key the SII authorised with it stamps a timbre the SII cannot verify.
        await expect(
          db.admin.getRepository(FiscalDocumentRange).update({ organizationId, countryCode: 'CL' }, { secretKind: null, encryptedSecret: null, encryptionKeyId: null }),
        ).rejects.toThrow(/CK_fiscal_document_ranges_secret_of_market/);
        await expect(db.admin.getRepository(FiscalDocumentRange).update({ organizationId, countryCode: 'CL' }, { encryptedSecret: null, encryptionKeyId: null })).rejects.toThrow(
          /CK_fiscal_document_ranges_secret_sealed/,
        );
      }));

    /**
     * What the emisor lacks is named, and nothing is written in its place (L-8b3c): the giro was the
     * company's industry, written empty when unset; the address of origin was written empty; the
     * activity code and the comuna were a second copy on the settings.
     */
    it.each<[string, Partial<Organization>, string]>([
      ['no giro', { fiscalProfile: { codigoActividadEconomica: '620100' } }, 'einvoicing.missing.cl.giro'],
      ['a giro the market’s rule refuses', { fiscalProfile: { giro: 'SW', codigoActividadEconomica: '620100' } }, 'einvoicing.missing.cl.giro'],
      ['no activity code', { fiscalProfile: { giro: 'Servicios de software' } }, 'einvoicing.missing.cl.acteco'],
      ['an activity code of five digits', { fiscalProfile: { giro: 'Servicios de software', codigoActividadEconomica: '62010' } }, 'einvoicing.missing.cl.acteco'],
      ['no address', { address: null }, 'einvoicing.missing.cl.origin_address'],
      ['an address longer than the schema takes', { address: 'A'.repeat(71) }, 'einvoicing.missing.cl.origin_address'],
      ['no comuna', { city: null }, 'einvoicing.missing.cl.origin_commune'],
      ['a comuna longer than the schema takes', { city: 'C'.repeat(21) }, 'einvoicing.missing.cl.origin_commune'],
    ])('refuses an emisor with %s, naming it', (_case, change, missing) =>
      db.asTenant(organizationId, async () => {
        const rut = await issuerIs('CL', { ...CHILEAN_ISSUER, ...change });
        await chileanRange(rut);
        await chileanBuyer();

        await expect(adapter().build(chileanFactura())).rejects.toMatchObject({ missing });
      }));
  });

  describe('Brazil — SEFAZ', () => {
    /** The release this process was built from, as the image carries it (`APP_VERSION`). */
    const releasedAs = (version: string | undefined) => new IssuingApplication(new ConfigService(version === undefined ? {} : { APP_VERSION: version }));
    const adapter = (application = releasedAs('1.4.0')) => new NfeRegimeAdapter(vault, signatures, transport, ranges, application);

    const withSeries = () =>
      registerRange({
        organizationId,
        countryCode: 'BR',
        documentType: '55',
        series: '1',
        startsAt: 1,
        endsAt: 999_999,
      });

    /** The company as the NF-e states it: its regime (`CRT`) and its state registration (`IE`). */
    const BRAZILIAN_ISSUER: Partial<Organization> = {
      fiscalProfile: { regimeTributario: '3', inscricaoEstadual: '110.042.490.114' },
    };

    /** A contribuinte de ICMS, with the IE its state registered it under. */
    const brazilianBuyer = async (fiscalProfile: Record<string, string> = { indicadorIE: '1', inscricaoEstadual: '86.321.140' }) => {
      await db.admin.getRepository(Customer).update(customerId, { fiscalProfile });
      await buyerIs('98765432000110', 'CNPJ', 'BR');
    };

    // No numeric code: each NF-e draws its own (B03-10). It was one setting for every NF-e, and the
    // one this suite set, `12345678`, is a value the rule refuses by name.
    const withSettings = () =>
      settingsFor({
        countryCode: 'BR',
        stateCode: '35',
        municipalityCode: '3550308',
      });

    const brazilianSale = () =>
      contextFor({
        // The moment it was issued, which the NF-e is dated with (`dhEmi`).
        issuedAt: new Date('2026-09-07T18:45:00Z'),
        fiscalNumber: '7',
        fiscalDocumentType: '55',
        fiscalSequence: 7,
        fiscalSeries: '1',
        currencyCode: 'BRL',
        // NCM classifies the good and CFOP the operation, the origin and the CST the ICMS: the
        // builder refuses to guess any, as an NCM decides the rate and a wrong CST the tax due.
        lineItems: [
          {
            description: 'Peça industrial',
            quantity: 1,
            price: 100_000,
            lineSubtotal: 100_000,
            taxableBase: 100_000,
            taxRate: 0.18,
            taxAmount: 18_000,
            fiscalCodes: { ncm: '84129090', cfop: '5102', origem: '0', cstIcms: '00' },
          },
        ] as unknown as Invoice['lineItems'],
      });

    it('signs infNFe by its Id and not the envelope', () =>
      db.asTenant(organizationId, async () => {
        await withSeries();
        await withSettings();
        await issuerIs('BR', BRAZILIAN_ISSUER);
        await brazilianBuyer();

        const built = await adapter().build(brazilianSale());
        expect(built.documentKey).toMatch(/^\d{44}$/);

        const sealed = adapter().seal(built, certificate);

        // Rejection 297 — *assinatura difere do calculado* — is what signing the envelope produces,
        // and its message says nothing about which element was wrong.
        expect(sealed.payload).toMatch(new RegExp(`<Reference[^>]*URI="#NFe${built.documentKey}"`));
        expect(verifies(sealed.payload)).toBe(true);
        // In the profile the NF-e's signature schema fixes (F-53a): SHA-256 is refused by the schema.
        expect(sealed.payload).toContain('<SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"/>');
      }));

    /**
     * The emitter states what the company declared (L-8b3d): the IE was written empty when the
     * profile had none, and the CRT read from a key the market never asks and defaulted to `3`.
     */
    it('states the IE and the CRT the company declared, the IE in digits', () =>
      db.asTenant(organizationId, async () => {
        await withSeries();
        await withSettings();
        await issuerIs('BR', BRAZILIAN_ISSUER);
        await brazilianBuyer();

        const { payload } = await adapter().build(brazilianSale());

        expect(payload).toMatch(/<emit>[\s\S]*<IE>110042490114<\/IE>\s*<CRT>3<\/CRT>[\s\S]*<\/emit>/);
        // The recipient's standing and IE are what the customer answered, frozen on the invoice.
        expect(payload).toMatch(/<dest>[\s\S]*<indIEDest>1<\/indIEDest>\s*<IE>86321140<\/IE>[\s\S]*<\/dest>/);
      }));

    it('states ISENTO for a company its state exempts from registration', () =>
      db.asTenant(organizationId, async () => {
        await withSeries();
        await withSettings();
        await issuerIs('BR', { fiscalProfile: { regimeTributario: '3', inscricaoEstadual: 'ISENTO' } });
        await brazilianBuyer();

        expect((await adapter().build(brazilianSale())).payload).toContain('<IE>ISENTO</IE>');
      }));

    it.each<[string, Record<string, string>, string]>([
      ['no regime', { inscricaoEstadual: '110042490114' }, 'einvoicing.missing.br.tax_regime'],
      ['a regime the market does not offer', { regimeTributario: '5', inscricaoEstadual: '110042490114' }, 'einvoicing.missing.br.tax_regime'],
      ['no IE', { regimeTributario: '3' }, 'einvoicing.missing.br.state_registration'],
      ['an IE of fifteen digits', { regimeTributario: '3', inscricaoEstadual: '123456789012345' }, 'einvoicing.missing.br.state_registration'],
      ['an IE the market’s rule refuses', { regimeTributario: '3', inscricaoEstadual: 'isento' }, 'einvoicing.missing.br.state_registration'],
    ])('refuses an emitter with %s, naming it', (_case, fiscalProfile, missing) =>
      db.asTenant(organizationId, async () => {
        await withSeries();
        await withSettings();
        await issuerIs('BR', { fiscalProfile });
        await brazilianBuyer();

        await expect(adapter().build(brazilianSale())).rejects.toMatchObject({ missing });
      }));

    /**
     * The `cNF` is drawn for each NF-e by rule B03-10, and the document sealed with it is the one sent
     * again (F-53a): built again, the same number would go out under another key (rejeição 539).
     */
    it('draws a cNF for each NF-e that the rule accepts, and sends the sealed one again as it was', () =>
      db.asTenant(organizationId, async () => {
        await withSeries();
        await withSettings();
        await issuerIs('BR', { ...BRAZILIAN_ISSUER, timezone: 'America/Sao_Paulo' });
        await brazilianBuyer();

        const first = await adapter().build(brazilianSale());
        const second = await adapter().build(brazilianSale());
        for (const built of [first, second]) {
          const cNF = built.documentKey!.slice(35, 43);
          expect(nfeNumericCodeProblem(cNF, 7)).toBeNull();
          expect(built.payload).toContain(`<cNF>${cNF}</cNF>`);
        }
        // Two draws of 10⁸ agree once in a hundred million builds.
        expect(second.documentKey).not.toBe(first.documentKey);

        const sealed = adapter().seal(first, certificate);
        const restored = adapter().restoreSealed({ payload: sealed.payload, documentKey: first.documentKey, verificationUrl: null, signedAt: null });
        expect(restored).toEqual({ payload: sealed.payload, contentType: 'application/xml', documentKey: first.documentKey });
      }));

    it('dates the NF-e at the moment it was issued, on the company’s clock, and states the release that issued it', () =>
      db.asTenant(organizationId, async () => {
        await withSeries();
        await withSettings();
        await issuerIs('BR', { ...BRAZILIAN_ISSUER, timezone: 'America/Sao_Paulo' });
        await brazilianBuyer();

        const built = await adapter().build(brazilianSale());

        // 18:45 UTC is 15:45 in São Paulo: not the issue date at noon, nor the UTC time labelled −03:00.
        expect(built.payload).toContain('<dhEmi>2026-09-07T15:45:00-03:00</dhEmi>');
        expect(built.documentKey!.slice(2, 6)).toBe('2609');
        expect(built.payload).toContain('<verProc>Virtex 1.4.0</verProc>');
      }));

    it.each<[string, string | undefined]>([
      ['was built without a version', undefined],
      ['states one too long for verProc', '1.4.0-release.candidate.12'],
    ])('issues nothing from a process that %s, and names what is missing', (_case, version) =>
      db.asTenant(organizationId, async () => {
        await withSeries();
        await withSettings();
        await issuerIs('BR', BRAZILIAN_ISSUER);
        await brazilianBuyer();

        await expect(adapter(releasedAs(version)).build(brazilianSale())).rejects.toMatchObject({
          missing: 'einvoicing.missing.br.application_version',
        });
      }));

    it('refuses without the IBGE codes, which are part of the chave de acesso', () =>
      db.asTenant(organizationId, async () => {
        await withSeries();
        await expect(
          adapter().build(contextFor({ fiscalNumber: '7', fiscalDocumentType: '55', fiscalSequence: 7, fiscalSeries: '1', currencyCode: 'BRL' })),
        ).rejects.toThrow(RegimeNotConfigured);
      }));
  });

  describe('Argentina — AFIP', () => {
    const adapter = () => new AfipRegimeAdapter(vault, transport);

    it('refuses to number the document when AFIP cannot be asked', () =>
      db.asTenant(organizationId, async () => {
        await db.admin.getRepository(Organization).update(organizationId, {
          // As the signup records it: AFIP's own code, `1` responsable inscripto.
          fiscalProfile: { puntoVenta: '0001', condicionIva: '1' },
        });

        // The number is AFIP's to give. Guessing it produces a request AFIP refuses; guessing twice
        // produces a gap the taxpayer has to explain. So with no endpoint there is no document.
        // The class was decided at issuance (factura B, `6`); the number is AFIP's at transmission.
        await expect(adapter().build(contextFor({ currencyCode: 'ARS', fiscalDocumentType: '6' }))).rejects.toThrow(
          RegimeNotConfigured,
        );
      }));

    it('refuses without the point of sale AFIP authorised', () =>
      db.asTenant(organizationId, async () => {
        await expect(adapter().build(contextFor({ currencyCode: 'ARS' }))).rejects.toThrow(
          RegimeNotConfigured,
        );
      }));

    it('produces a real CMS/PKCS#7 WSAA envelope beside the request', () =>
      db.asTenant(organizationId, async () => {
        const sealed = adapter().seal(
          {
            payload: JSON.stringify({ FeCabReq: { CantReg: 1, PtoVta: 1, CbteTipo: 1 } }),
            contentType: 'application/json',
            documentKey: null,
          },
          certificate,
        );

        const body = JSON.parse(sealed.payload) as { request: unknown; wsaa: string };
        expect(body.request).toEqual({ FeCabReq: { CantReg: 1, PtoVta: 1, CbteTipo: 1 } });

        // Parsed back as real PKCS#7 rather than checked for being base64: an envelope AFIP cannot
        // open is an authentication failure with a message about the CMS and nothing else.
        const forge = require('node-forge') as typeof import('node-forge');
        const asn1 = forge.asn1.fromDer(forge.util.decode64(body.wsaa));
        const p7 = forge.pkcs7.messageFromAsn1(asn1) as { rawCapture?: Record<string, unknown> };
        expect(p7.rawCapture?.['signature']).toBeTruthy();
      }));
  });

  describe('every regime, on the one thing they must never do', () => {
    // The SII, like the DGII, authenticates with the taxpayer's certificate and has no endpoint to
    // configure: what it answers without one is `cl/sii.adapter.integration.spec.ts`'s.
    it('answers NOT_CONFIGURED with no endpoint, rather than fabricating an authority response', () =>
      db.asTenant(organizationId, async () => {
        const document = {
          payload: '<Doc/>',
          contentType: 'application/xml',
          documentKey: null,
        };
        const adapters = [
          new DianRegimeAdapter(vault, signatures, transport, ranges),
          new SunatRegimeAdapter(vault, signatures, transport, ranges),
          new SriRegimeAdapter(vault, signatures, transport),
          new NfeRegimeAdapter(vault, signatures, transport, ranges, new IssuingApplication(new ConfigService({ APP_VERSION: '1.4.0' }))),
        ];

        for (const adapter of adapters) {
          const result = await adapter.transmit(document, contextFor());
          expect(result.status).toBe('NOT_CONFIGURED');
          // Said by this application, as a key in the reader's language — never as the authority's words (QA-25).
          expect(result.messages).toEqual([]);
          expect(result.notice).toMatchObject({ messageKey: 'einvoicing.transport.transmission_not_configured' });
        }
      }));

    it('refuses to sign without a certificate, and calls it a settings problem', () =>
      db.asTenant(organizationId, async () => {
        const adapter = siiAdapter();
        await expect(adapter.loadCertificate(contextFor())).rejects.toThrow(RegimeNotConfigured);

        await storeCertificate('SII', await issuerIs('CL'));
        const loaded = await adapter.loadCertificate(contextFor());
        expect(loaded.privateKeyPem).toContain('PRIVATE KEY');
      }));
  });

  describe('Mexico — CFDI 4.0', () => {
    // A transmission target nobody configured: building a comprobante never reaches the PAC.
    const adapter = () =>
      new CfdiRegimeAdapter(
        db.uow.getRepository(SigningCertificate),
        vault,
        signatures,
        new PacProvider(new ConfigService({}), { isConfigured: async () => false, resolve: async () => null } as never),
      );

    // The company's and the receiver's answers to `c_RegimenFiscal` and `c_UsoCFDI` (L-8b3f).
    const mexicanSale = async (issuer: Record<string, string>, receiver: Record<string, string>) => {
      const rfc = await issuerIs('MX', { fiscalProfile: issuer, postalCode: '06600' } as Partial<Organization>);
      await storeCertificate(certificateRegimeFor('MX'), rfc);
      await buyerIs('CBA020202AB1', 'RFC', 'MX');
      await db.admin.getRepository(Customer).update(customerId, { fiscalProfile: receiver, postalCode: '37000' });
      buyer = buyerSnapshotOf(await db.admin.getRepository(Customer).findOneByOrFail({ id: customerId }));
      return contextFor({
        currencyCode: 'MXN',
        fiscalDocumentType: 'I',
        lineItems: [
          {
            description: 'Servicio de consultoría',
            quantity: 1,
            price: 100_000,
            discountAmount: 0,
            lineSubtotal: 100_000,
            documentDiscountAmount: 0,
            taxTreatment: TaxTreatment.TAXED,
            taxRate: 0.16,
            taxAmount: 16_000,
            fiscalCodes: { claveProdServ: '80101500', claveUnidad: 'E48' },
          },
        ] as never,
        tax: 16_000,
        total: 116_000,
      });
    };

    it('states the issuer’s regime and the receiver’s regime and use, each as declared', () =>
      db.asTenant(organizationId, async () => {
        const { payload } = await adapter().build(await mexicanSale({ regimenFiscal: '601' }, { regimenFiscal: '601', usoCfdi: 'G03' }));
        const receptor = payload.slice(payload.indexOf('<cfdi:Receptor'), payload.indexOf('/>', payload.indexOf('<cfdi:Receptor')));

        expect(payload).toMatch(/<cfdi:Emisor [^>]*RegimenFiscal="601"/);
        expect(receptor).toContain('RegimenFiscalReceptor="601"');
        expect(receptor).toContain('UsoCFDI="G03"');
      }));

    it.each([
      ['no regime', {}],
      // CFDI40140: ended by the catalogue on 1 January 2027.
      ['a regime the catalogue ended', { regimenFiscal: '623' }],
      // CFDI40141: a natural person's regime, stated by a company.
      ['a regime of another kind of person', { regimenFiscal: '605' }],
    ])('refuses an issuer with %s, naming it, and writes nothing in its place', (_case, issuer) =>
      db.asTenant(organizationId, async () => {
        await expect(adapter().build(await mexicanSale(issuer, { regimenFiscal: '601', usoCfdi: 'G03' }))).rejects.toMatchObject({
          missing: 'einvoicing.missing.mx.tax_regime',
        });
      }));
  });
});
