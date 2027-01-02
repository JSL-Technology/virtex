import { ConfigService } from '@nestjs/config';
import { EntityManager } from 'typeorm';
import { Customer } from '../../customers/entities/customer.entity';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { Invoice, InvoiceType } from '../entities/invoice.entity';
import { CertificateVaultService } from '../../einvoicing/services/certificate-vault.service';
import { FiscalRangeRegistration, FiscalRangeService } from '../../einvoicing/services/fiscal-range.service';
import { FiscalDocumentRange, FiscalRangeSecretKind } from '../../einvoicing/entities/fiscal-document-range.entity';
import { FiscalEnvironment, FiscalRegimeSettings } from '../../einvoicing/entities/fiscal-regime-settings.entity';
import { IssuedFiscalNumbersRegistry } from '../../contracts/fiscal-records/issued-fiscal-numbers.registry';
import { InvoiceIssuedFiscalNumbers } from '../issued-fiscal-numbers.source';
import { PosIssuedFiscalNumbers } from '../../pos/issued-fiscal-numbers.source';
import { FiscalAdapterFactory } from './fiscal-adapter.factory';
import { FiscalAdapter, FiscalAssignmentContext } from '../interfaces/fiscal-adapter.interface';
import { assignTestTaxId } from '../../common/database/testing/test-taxpayer';
import { authorisationFile } from '../../einvoicing/regimes/cl/authorised-folios.testing';
import { siiRut } from '../../einvoicing/regimes/cl/sii-rut';

/**
 * Fiscal numbering in every market that numbers from a range, against a real PostgreSQL.
 *
 * ## What this is actually testing
 *
 * Not that a function returns a string. That a fiscal number is handed out **once**, in the format
 * the authority reads, from a range the authority granted — and that every way it can go wrong
 * silently is refused: a range that ran out, a range whose authorisation lapsed, two concurrent
 * issuances racing for one number, a range registered over another or over numbers already on
 * documents, two submissions of the same range at once.
 *
 * The races are the ones no unit test with a mocked repository can reach, and they are the ones
 * that produce a duplicate fiscal number in production. They are tested here with real
 * transactions, because `SELECT … FOR UPDATE` and an advisory lock only mean anything in a database.
 *
 * One engine numbers every market (`MarketFiscalAdapter`, through `FiscalAdapterFactory`); what
 * differs is each market's declared numbering, so each market is exercised through the same door.
 */
describeWithDb('fiscal numbering, one engine for every market', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let ranges: FiscalRangeService;
  let vault: CertificateVaultService;
  let factory: FiscalAdapterFactory;
  let organizationId: string;
  /** The company's RUT: what the SII authorises its folios to. */
  let rut: string;
  let customerId: string;
  const TODAY = '2026-11-09';
  // A Colombian adquiriente's answers to what the DIAN asks of it: its responsibilities, and the tax
  // it is responsible for (Anexo técnico 1.9, tables 13.2.6.1 and 13.2.6.2).
  const COLOMBIAN_BUYER = { responsabilidadesFiscales: 'O-13', tributo: '01' };

  beforeAll(async () => {
    db = await openAppRoleHarness();

    // A real key, not a placeholder: the encrypted secret on a Chilean CAF range is decrypted for
    // real in the test that reads it back, so an AES round-trip that does not work would fail here.
    vault = new CertificateVaultService({
      get: (key: string) => (key === 'SIGNING_CERT_ENCRYPTION_KEY' ? 'clave-de-pruebas-suficientemente-larga' : undefined),
    } as unknown as ConfigService);
    // The documents that carry drawn numbers answer for themselves, as they do in the application.
    const issued = new IssuedFiscalNumbersRegistry();
    new InvoiceIssuedFiscalNumbers(issued).onModuleInit();
    new PosIssuedFiscalNumbers(issued).onModuleInit();
    ranges = new FiscalRangeService(vault, issued);
    factory = new FiscalAdapterFactory(ranges, db.uow);
  });

  afterAll(async () => {
    await db?.close();
  });

  beforeEach(async () => {
    organizationId = await createTestOrganization(db.admin, 'QA-Numeración');
    // A responsable inscripto, for the market whose class follows from the issuer's VAT condition.
    await db.admin.query(
      `UPDATE "organizations" SET "country" = 'CL', "timezone" = 'America/Santiago', "fiscal_profile" = $2 WHERE "id" = $1`,
      [organizationId, JSON.stringify({ condicionIva: '1' })],
    );
    rut = await assignTestTaxId(db.admin, organizationId, { country: 'CL' });

    const customer = await db.admin.getRepository(Customer).save(
      db.uow.getRepository(Customer).create({
        organizationId,
        companyName: 'Comprador',
        email: `comprador-${Date.now()}@example.test`,
        taxId: '20123456786',
        identityDocumentTypeCode: 'CUIT',
        identityDocumentCountry: 'AR',
        // A CUIT is issued to companies and natural persons alike: the customer says which it is.
        taxpayerKind: 'company',
      } as unknown as Customer),
    );
    customerId = customer.id;
  });

  afterEach(async () => {
    await deleteTestOrganizations(db.admin, organizationId);
  });

  const register = (input: Omit<FiscalRangeRegistration, 'organizationId' | 'today'> & { today?: string }) =>
    db.uow.transaction((manager) => ranges.register(manager, { organizationId, today: TODAY, ...withAuthorisation(input) }));

  /**
   * A Chilean range is registered with the authorisation the SII delivers with every range — the
   * company's, for that type and exactly those folios — as the settings screen registers one (F-47).
   */
  const withAuthorisation = <T extends Pick<FiscalRangeRegistration, 'countryCode' | 'documentType' | 'startsAt' | 'endsAt' | 'secret'>>(input: T): T =>
    input.countryCode === 'CL' && input.secret === undefined
      ? { ...input, secret: authorisationFile({ rut: siiRut(rut) as string, documentType: input.documentType, from: input.startsAt, to: input.endsAt }).xml }
      : input;

  /** An invoice good enough to be numbered. Nothing here is posted; numbering is upstream of that. */
  /** A document that names no buyer by a number: no number, and no document beside it. */
  const NO_BUYER_DOCUMENT = { customerTaxId: null, customerTaxIdType: null, customerTaxIdCountry: null } as const;

  const invoiceFor = (overrides: Partial<Invoice> = {}): Invoice =>
    ({
      id: '00000000-0000-0000-0000-000000000000',
      organizationId,
      customerId,
      // Denormalised onto the document at issuance, exactly as `issueWithin` leaves it: a Chilean
      // company, with the giro it answered and the street and comuna the SII requires on a factura
      // (L-8b3c). Another market's test states its own buyer.
      customerTaxId: '76086428-5',
      customerTaxIdType: 'RUT',
      customerTaxIdCountry: 'CL',
      customerTaxpayerKind: 'company',
      customerFiscalProfile: { giro: 'Comercio al por mayor' },
      customerAddress: 'Av. Brasil 1234',
      customerCity: 'Valparaíso',
      type: InvoiceType.INVOICE,
      issueDate: TODAY,
      currencyCode: 'CLP',
      subtotal: 100_000,
      tax: 19_000,
      total: 119_000,
      branchId: null,
      ...overrides,
    }) as unknown as Invoice;

  const contextFor = (manager: EntityManager, overrides: Partial<Invoice> = {}, requestedType?: string): FiscalAssignmentContext => ({
    invoice: invoiceFor(overrides),
    organizationId,
    manager,
    requestedType: requestedType ?? null,
  });

  const market = (code: string): FiscalAdapter => factory.forCountry(code);
  const issue = (code: string, overrides: Partial<Invoice> = {}, requestedType?: string) =>
    db.uow.transaction((manager) => market(code).assignSalesNumber(contextFor(manager, overrides, requestedType)));

  /** The active range of a type, locked in the caller's transaction; a test expecting none fails here. */
  const lockedRange = async (manager: EntityManager, countryCode: string, documentType: string) => {
    const range = await ranges.lockActive(manager, { organizationId, countryCode, documentType, series: '' });
    if (!range) throw new Error(`no active ${countryCode}/${documentType} range`);
    return range;
  };

  const settingsFor = (partial: Partial<FiscalRegimeSettings>) =>
    db.admin.getRepository(FiscalRegimeSettings).save(
      db.uow.getRepository(FiscalRegimeSettings).create({ organizationId, environment: FiscalEnvironment.CERTIFICATION, ...partial }),
    );

  describe('Chile — SII', () => {
    /** The last folio the 33 range handed out: a refused document must not have spent one. */
    const nextFolio = () =>
      db.uow.transaction(async (manager) => Number((await lockedRange(manager, 'CL', '33')).currentSequence));

    it('draws the folio from the CAF authorised for the type the sale is, and records it', () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'CL', documentType: '33', startsAt: 500, endsAt: 599, authorizationCode: 'CAF-2026-33' });

        const assignment = await issue('CL');

        // A bare folio: the SII writes no prefix and no padding.
        expect(assignment).toMatchObject({ fiscalNumber: '500', documentType: '33', sequence: 500, series: '' });
      }));

    it('refuses an afecta folio for an exempt sale, rather than quietly issuing the exenta one', () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'CL', documentType: '34', startsAt: 1, endsAt: 100 });
        await expect(issue('CL', { tax: 0, total: 100_000 }, '33')).rejects.toMatchObject({
          messageKey: 'invoices.you_asked_type_requested_document_type',
        });
      }));

    /**
     * What the SII requires of a factura's receptor beyond its RUT (Formato DTE v2.5, fields 57, 60
     * and 61): its giro, and the street and comuna of its address. A document lacking one is refused
     * before a folio is drawn for it, naming what is missing, and one whose address is longer than
     * the schema takes is refused rather than cut to fit.
     */
    it.each<[string, Partial<Invoice>, Record<string, unknown>]>([
      ['no giro', { customerFiscalProfile: {} }, { messageKey: 'invoices.buyer_fiscal_field_missing', params: { field: 'Giro comercial', authority: 'SII' } }],
      ['no street', { customerAddress: null }, { messageKey: 'invoices.buyer_street_missing', params: { type: '33', authority: 'SII' } }],
      ['no comuna', { customerCity: '  ' }, { messageKey: 'invoices.buyer_locality_missing', params: { type: '33', locality: 'Comuna' } }],
      ['a street longer than 70', { customerAddress: 'A'.repeat(71) }, { messageKey: 'invoices.buyer_street_too_long', params: { maxLength: 70 } }],
      ['a comuna longer than 20', { customerCity: 'C'.repeat(21) }, { messageKey: 'invoices.buyer_locality_too_long', params: { maxLength: 20 } }],
    ])('refuses a factura to a buyer with %s, before spending a folio', (_case, change, refusal) =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'CL', documentType: '33', startsAt: 1, endsAt: 100 });
        const before = await nextFolio();

        await expect(issue('CL', change)).rejects.toMatchObject(refusal);
        expect(await nextFolio()).toBe(before);
      }));

    it('numbers a nota de crédito whose buyer states no address, which a note may leave out', () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'CL', documentType: '61', startsAt: 1, endsAt: 100 });

        const note = await db.uow.transaction((manager) =>
          market('CL').assignCreditNoteNumber({
            ...contextFor(manager, { type: InvoiceType.CREDIT_NOTE, customerAddress: null, customerCity: null } as Partial<Invoice>),
            originalInvoice: { fiscalDocumentType: '33', fiscalNumber: '500' } as Invoice,
          }),
        );
        expect(note).toMatchObject({ documentType: '61', fiscalNumber: '1' });
      }));

    it('keeps the authorisation encrypted at rest, as it was delivered, and hands it back only when asked for', () =>
      db.asTenant(organizationId, async () => {
        const authorisation = authorisationFile({ rut: siiRut(rut) as string, documentType: '33', from: 1, to: 10 });
        await register({ countryCode: 'CL', documentType: '33', startsAt: 1, endsAt: 10, secret: authorisation.xml });

        const stored = await db.uow.getRepository(FiscalDocumentRange).findOneByOrFail({ organizationId, countryCode: 'CL', documentType: '33', isActive: true });
        // A database dump with a CAF in the clear lets whoever reads it stamp documents in the taxpayer's name.
        expect(stored.encryptedSecret).toBeTruthy();
        expect(stored.encryptedSecret).not.toContain('RSASK');
        expect((await vault.decrypt(stored.encryptedSecret as string)).toString('utf8')).toBe(authorisation.xml);
        // The kind is the market's, recorded without the caller stating it.
        expect(stored.secretKind).toBe(FiscalRangeSecretKind.AUTHORISED_FOLIOS);

        const drawn = await db.uow.transaction((manager) =>
          ranges.drawNext(manager, { organizationId, countryCode: 'CL', documentType: '33', today: TODAY, withSecret: true }),
        );
        expect(drawn.secret).toBe(authorisation.xml);
        expect(drawn.secretKind).toBe(FiscalRangeSecretKind.AUTHORISED_FOLIOS);
      }));

    it('refuses a secret where the market’s authority issues none with its ranges', () =>
      db.asTenant(organizationId, async () => {
        await expect(register({ countryCode: 'PE', documentType: '01', series: 'F001', startsAt: 1, endsAt: 10, secret: 'algo' })).rejects.toMatchObject({
          messageKey: 'einvoicing.range_secret_not_issued_by_authority',
        });
      }));
  });

  describe('Peru — SUNAT', () => {
    it('writes the number as SUNAT reads it, and records the series it was drawn from', () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'PE', documentType: '01', series: 'F001', startsAt: 123, endsAt: 999 });
        const assignment = await issue('PE', { currencyCode: 'PEN', customerTaxId: '20123456786', customerTaxIdType: 'RUC', customerTaxIdCountry: 'PE' });
        expect(assignment).toMatchObject({ fiscalNumber: 'F001-00000123', documentType: '01', sequence: 123, series: 'F001' });
      }));

    it('issues a boleta when the buyer holds no RUC, and honours an explicit boleta for one who does', () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'PE', documentType: '03', series: 'B001', startsAt: 1, endsAt: 999 });

        const inferred = await issue('PE', { currencyCode: 'PEN', ...NO_BUYER_DOCUMENT });
        expect(inferred).toMatchObject({ documentType: '03', fiscalNumber: 'B001-00000001' });
        // SUNAT permits a boleta to a buyer with a RUC, so an explicit request is honoured.
        const requested = await issue('PE', { currencyCode: 'PEN', customerTaxId: '20123456786', customerTaxIdType: 'RUC', customerTaxIdCountry: 'PE' }, '03');
        expect(requested.documentType).toBe('03');
      }));

    it('refuses a range whose series letter contradicts its type, for every document it would number', () =>
      db.asTenant(organizationId, async () => {
        await expect(register({ countryCode: 'PE', documentType: '03', series: 'F002', startsAt: 1, endsAt: 10 })).rejects.toMatchObject({
          messageKey: 'einvoicing.series_series_does_not_match_document',
        });
      }));

    it("draws a note from a series of its document's letter, even when another is in force", () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'PE', documentType: '07', series: 'FC01', startsAt: 1, endsAt: 100 });
        await register({ countryCode: 'PE', documentType: '07', series: 'BC01', startsAt: 1, endsAt: 100 });

        const note = await db.uow.transaction((manager) =>
          market('PE').assignCreditNoteNumber({
            ...contextFor(manager, { type: InvoiceType.CREDIT_NOTE, currencyCode: 'PEN', ...NO_BUYER_DOCUMENT }),
            originalInvoice: { fiscalDocumentType: '03', fiscalNumber: 'B001-00000004' } as Invoice,
          }),
        );
        expect(note).toMatchObject({ documentType: '07', series: 'BC01', fiscalNumber: 'BC01-00000001' });
      }));
  });

  describe('Ecuador — SRI', () => {
    it("composes establishment, emission point and a nine-digit sequential, from that point's range", () =>
      db.asTenant(organizationId, async () => {
        await settingsFor({ countryCode: 'EC', establishment: '001', emissionPoint: '002' });
        await register({ countryCode: 'EC', documentType: '01', series: '001-002', startsAt: 45, endsAt: 1_000 });

        const assignment = await issue('EC', { currencyCode: 'USD' });
        expect(assignment).toMatchObject({ fiscalNumber: '001-002-000000045', sequence: 45, series: '001-002' });
      }));

    it("numbers a branch's invoice under its own establishment, from its own emission point's range", () =>
      db.asTenant(organizationId, async () => {
        await settingsFor({ countryCode: 'EC', establishment: '001', emissionPoint: '001' });
        const [branch] = await db.admin.query(
          `INSERT INTO "branches" ("organization_id", "code", "name", "fiscal_establishment_code", "emission_point_code")
           VALUES ($1, 'GYE', 'Guayaquil', '2', '3') RETURNING "id"`,
          [organizationId],
        );
        await register({ countryCode: 'EC', documentType: '01', series: '001-001', startsAt: 500, endsAt: 1_000 });
        await register({ countryCode: 'EC', documentType: '01', series: '002-003', startsAt: 7, endsAt: 1_000 });

        const assignment = await issue('EC', { currencyCode: 'USD', branchId: branch.id } as Partial<Invoice>);
        expect(assignment.fiscalNumber).toBe('002-003-000000007');
      }));

    it('refuses to number at all when the emission point is not configured', () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'EC', documentType: '01', series: '001-001', startsAt: 1, endsAt: 10 });
        await expect(issue('EC', { currencyCode: 'USD' })).rejects.toMatchObject({ messageKey: 'invoices.issuing_point_missing' });
      }));

    it('refuses a range registered without the emission point it belongs to', () =>
      db.asTenant(organizationId, async () => {
        await expect(register({ countryCode: 'EC', documentType: '01', startsAt: 1, endsAt: 10 })).rejects.toMatchObject({
          messageKey: 'einvoicing.series_series_does_not_match_document',
        });
      }));
  });

  describe('Colombia — DIAN, Brazil — SEFAZ', () => {
    it('prefixes the consecutive with the resolution prefix, and the expiry travels with the number', () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'CO', documentType: '01', series: 'FE2', startsAt: 1_000, endsAt: 2_000, authorizationCode: '18760000001', validUntil: '2027-12-31', secret: 'clave-tecnica-de-la-resolucion' });
        // The adquiriente states its responsibilities and the tax it is responsible for (L-8b3e).
        const assignment = await issue('CO', { currencyCode: 'COP', customerFiscalProfile: COLOMBIAN_BUYER });
        // A prefix carrying a digit is exactly what reading the consecutive back out of the number got wrong.
        expect(assignment).toMatchObject({ fiscalNumber: 'FE21000', sequence: 1_000, series: 'FE2', expiresAt: '2027-12-31' });
      }));

    it('numbers no document for a buyer that has not stated what its RUT records, or stated it alongside «No aplica – Otros»', () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'CO', documentType: '01', series: 'FE2', startsAt: 1_000, endsAt: 2_000, authorizationCode: '18760000001', validUntil: '2027-12-31', secret: 'clave-tecnica-de-la-resolucion' });
        const sale = (customerFiscalProfile: Record<string, string>) => issue('CO', { currencyCode: 'COP', customerFiscalProfile });

        await expect(sale({})).rejects.toMatchObject({ messageKey: 'invoices.buyer_fiscal_field_missing', params: { field: 'Responsabilidades fiscales', authority: 'DIAN' } });
        await expect(sale({ responsabilidadesFiscales: 'O-13' })).rejects.toMatchObject({
          messageKey: 'invoices.buyer_fiscal_field_missing',
          params: expect.objectContaining({ field: 'Tributo del que es responsable' }),
        });
        await expect(sale({ responsabilidadesFiscales: 'O-13,R-99-PN', tributo: '01' })).rejects.toMatchObject({ messageKey: 'invoices.buyer_fiscal_field_invalid' });
        // Nothing was spent on the documents it refused.
        expect(await sale(COLOMBIAN_BUYER)).toMatchObject({ fiscalNumber: 'FE21000', sequence: 1_000 });
      }));

    it('numbers within the série and writes the nNF bare', () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'BR', documentType: '55', series: '1', startsAt: 7, endsAt: 999_999 });
        // An NF-e names its buyer by CPF or CNPJ, and states its standing before the ICMS (L-8b3d).
        const assignment = await issue('BR', {
          currencyCode: 'BRL',
          customerTaxId: '11222333000181',
          customerTaxIdType: 'CNPJ',
          customerTaxIdCountry: 'BR',
          customerFiscalProfile: { indicadorIE: '1', inscricaoEstadual: '86.321.140' },
        });
        expect(assignment).toMatchObject({ fiscalNumber: '7', documentType: '55', sequence: 7, series: '1' });
      }));

    it('numbers no NF-e for a buyer that has not stated its ICMS standing, or whose IE its standing requires', () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'BR', documentType: '55', series: '1', startsAt: 7, endsAt: 999_999 });
        const sale = (customerFiscalProfile: Record<string, string>) =>
          issue('BR', { currencyCode: 'BRL', customerTaxId: '11222333000181', customerTaxIdType: 'CNPJ', customerTaxIdCountry: 'BR', customerFiscalProfile });

        await expect(sale({})).rejects.toMatchObject({ messageKey: 'invoices.buyer_fiscal_field_missing' });
        await expect(sale({ indicadorIE: '1' })).rejects.toMatchObject({
          messageKey: 'invoices.buyer_fiscal_field_missing',
          params: expect.objectContaining({ field: 'Inscrição Estadual' }),
        });
        await expect(sale({ indicadorIE: '2', inscricaoEstadual: '86321140' })).rejects.toMatchObject({
          messageKey: 'invoices.buyer_fiscal_field_invalid',
        });
        // Nothing was spent on the documents it refused.
        expect(await sale({ indicadorIE: '2' })).toMatchObject({ fiscalNumber: '7', sequence: 7 });
      }));
  });

  describe('the markets whose authority assigns the identity', () => {
    it('Mexico records the comprobante type and no number, because the PAC assigns the UUID', () =>
      db.asTenant(organizationId, async () => {
        // The receiver states its regime and the use it asks for (L-8b3f).
        expect(await issue('MX', { currencyCode: 'MXN', customerFiscalProfile: { regimenFiscal: '601', usoCfdi: 'G03' } })).toEqual({
          fiscalNumber: null,
          documentType: 'I',
          expiresAt: null,
          sequence: null,
          series: null,
        });
      }));

    it('Mexico records no comprobante for a receiver without its regime, or with a use its regime does not admit', () =>
      db.asTenant(organizationId, async () => {
        const sale = (customerFiscalProfile: Record<string, string>) => issue('MX', { currencyCode: 'MXN', customerFiscalProfile });
        await expect(sale({})).rejects.toMatchObject({ messageKey: 'invoices.buyer_fiscal_field_missing', params: { field: 'Régimen fiscal', authority: 'SAT' } });
        await expect(sale({ regimenFiscal: '601' })).rejects.toMatchObject({ messageKey: 'invoices.buyer_fiscal_field_missing', params: expect.objectContaining({ field: 'Uso del CFDI' }) });
        // A personal deduction, stated for a company (CFDI40161).
        await expect(sale({ regimenFiscal: '601', usoCfdi: 'D01' })).rejects.toMatchObject({ messageKey: 'invoices.buyer_fiscal_field_invalid' });
      }));

    /**
     * The class follows from both VAT conditions (RG 5616, L-8b3b): a responsable inscripto issues A
     * to a buyer registered as one or as a monotributista, B to a consumidor final. A buyer that has
     * not answered is refused: the class was guessed as B, which AFIP rejects for a registered buyer.
     */
    it('Argentina records the class AFIP will number, from the issuer and the buyer, and no number', () =>
      db.asTenant(organizationId, async () => {
        expect(await issue('AR', { currencyCode: 'ARS', customerFiscalProfile: { condicionIva: '5' } })).toMatchObject({
          fiscalNumber: null,
          documentType: '6',
          sequence: null,
        });
        const registered = {
          currencyCode: 'ARS',
          customerTaxId: '30709876542',
          customerTaxIdType: 'CUIT',
          customerTaxIdCountry: 'AR',
          customerTaxpayerKind: 'company',
          customerFiscalProfile: { condicionIva: '1' },
        } as Partial<Invoice>;
        expect(await issue('AR', registered)).toMatchObject({ fiscalNumber: null, documentType: '1', sequence: null });
        await expect(issue('AR', { currencyCode: 'ARS' })).rejects.toMatchObject({
          messageKey: 'invoices.buyer_fiscal_field_missing',
          params: { authority: 'AFIP' },
        });
      }));

    it('a range is refused where the market does not number from one: it would never be drawn', () =>
      db.asTenant(organizationId, async () => {
        for (const countryCode of ['MX', 'AR', 'US']) {
          await expect(register({ countryCode, documentType: 'I', startsAt: 1, endsAt: 10 })).rejects.toMatchObject({
            messageKey: 'einvoicing.market_does_not_number_from_ranges',
          });
        }
      }));
  });

  describe('Dominican Republic — DGII', () => {
    it('draws the comprobante the buyer qualifies for, written by the catalogue mask, and the till receipt', () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'DO', documentType: 'E32', startsAt: 1, endsAt: 100, validUntil: '2027-12-31' });
        await register({ countryCode: 'DO', documentType: 'B02', startsAt: 1, endsAt: 100, validUntil: '2027-12-31' });

        const consumo = await issue('DO', { currencyCode: 'DOP', ...NO_BUYER_DOCUMENT });
        expect(consumo).toMatchObject({ fiscalNumber: 'E320000000001', documentType: 'E32', expiresAt: '2027-12-31', sequence: 1, series: '' });

        const tillReceipt = market('DO').assignTillReceiptNumber;
        if (!tillReceipt) throw new Error('the Dominican market hands consumers a receipt from the till');
        // With an e-NCF range in force the till hands out the electronic consumo (audit 2026-12-10, C-06).
        const receipt = await db.uow.transaction((manager) => tillReceipt({ organizationId, today: TODAY, manager }));
        expect(receipt).toMatchObject({ fiscalNumber: 'E320000000002', documentType: 'E32', sequence: 2 });
      }));

    it('numbers a note under a declared contingency from the pre-printed range, and from the e-NCF one only without it (R-03)', () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'DO', documentType: 'E34', startsAt: 1, endsAt: 100, validUntil: '2027-12-31' });
        const note = (over: Partial<FiscalAssignmentContext> = {}) =>
          db.uow.transaction((manager) =>
            market('DO').assignCreditNoteNumber({
              ...contextFor(manager, { type: InvoiceType.CREDIT_NOTE, currencyCode: 'DOP' }),
              preferTraditional: true,
              originalInvoice: { fiscalDocumentType: 'E31', fiscalNumber: 'E310000000009' } as Invoice,
              ...over,
            }),
          );
        // The company holds no B04 range: the electronic note is all it can issue.
        expect(await note()).toMatchObject({ documentType: 'E34', fiscalNumber: 'E340000000001' });
        await register({ countryCode: 'DO', documentType: 'B04', startsAt: 1, endsAt: 100, validUntil: '2027-12-31' });
        expect(await note()).toMatchObject({ documentType: 'B04', fiscalNumber: 'B0400000001' });
        // A type asked for is the one issued.
        expect(await note({ requestedType: 'E34' })).toMatchObject({ documentType: 'E34', fiscalNumber: 'E340000000002' });
      }));

    it('refuses an NCF range without the expiry the DGII states, or with a series it does not have', () =>
      db.asTenant(organizationId, async () => {
        await expect(register({ countryCode: 'DO', documentType: 'B01', startsAt: 1, endsAt: 100 })).rejects.toMatchObject({
          messageKey: 'einvoicing.range_expiry_date_required',
        });
        await expect(register({ countryCode: 'DO', documentType: 'B01', series: 'A', startsAt: 1, endsAt: 100, validUntil: '2027-12-31' })).rejects.toMatchObject({
          messageKey: 'einvoicing.series_series_does_not_match_document',
        });
        await expect(register({ countryCode: 'DO', documentType: 'B01', startsAt: 1, endsAt: 100, validUntil: '2026-11-08' })).rejects.toMatchObject({
          messageKey: 'einvoicing.range_authorization_already_expired',
        });
      }));

    it('closes a declared stretch from the next unissued number, never one already issued, and skips none', () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'DO', documentType: 'E31', startsAt: 1, endsAt: 100, validUntil: '2027-12-31' });
        await issue('DO', { currencyCode: 'DOP', customerTaxId: '130456781', customerTaxIdType: 'RNC', customerTaxIdCountry: 'DO' }); // E310000000001 is issued.

        await db.uow.transaction(async (manager) => {
          const range = await lockedRange(manager, 'DO', 'E31');
          expect(() => ranges.assertClosableStretch(range, 1, 10)).toThrow(expect.objectContaining({ messageKey: 'einvoicing.range_stretch_already_issued' }));
          expect(() => ranges.assertClosableStretch(range, 3, 10)).toThrow(expect.objectContaining({ messageKey: 'einvoicing.range_stretch_must_start_at_next' }));
          expect(() => ranges.assertClosableStretch(range, 2, 101)).toThrow(expect.objectContaining({ messageKey: 'einvoicing.range_stretch_beyond_end' }));
          ranges.assertClosableStretch(range, 2, 10);
          await ranges.closeThrough(manager, range, 10);
        });

        // The numbers declared void are never drawn, and the first one after them is not skipped.
        expect((await issue('DO', { currencyCode: 'DOP', customerTaxId: '130456781', customerTaxIdType: 'RNC', customerTaxIdCountry: 'DO' })).fiscalNumber).toBe('E310000000011');

        await db.uow.transaction(async (manager) => {
          const range = await lockedRange(manager, 'DO', 'E31');
          await ranges.closeThrough(manager, range, 100);
        });
        // A range closed to its last number is retired.
        expect(await db.uow.getRepository(FiscalDocumentRange).countBy({ organizationId, countryCode: 'DO', documentType: 'E31', isActive: true })).toBe(0);
      }));
  });

  describe('the invariants a fiscal number lives or dies by', () => {
    it('never hands the same number to two concurrent issuances', () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'CL', documentType: '33', startsAt: 1, endsAt: 100 });
        // Without `FOR UPDATE` both read `current_sequence` as 0 and both return folio 1.
        // Two invoices issued by two requests: two units of work racing on two connections.
        const apart = () => db.asTenant(organizationId, () => issue('CL'));
        const [first, second] = await Promise.all([apart(), apart()]);
        expect([first.fiscalNumber, second.fiscalNumber].sort()).toEqual(['1', '2']);
      }));

    it('refuses once the range is exhausted, instead of numbering past its upper bound', () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'CL', documentType: '33', startsAt: 1, endsAt: 2 });
        expect((await issue('CL')).fiscalNumber).toBe('1');
        expect((await issue('CL')).fiscalNumber).toBe('2');
        await expect(issue('CL')).rejects.toMatchObject({ messageKey: 'einvoicing.authorized_range_type_type_exhausted_range' });
      }));

    it('refuses a range whose authorisation lapsed after it was registered, however many numbers are left', () =>
      db.asTenant(organizationId, async () => {
        // Registered in force, then the date passed: written directly, as time would leave it — with
        // the technical key the DIAN issued with the resolution, which every Colombian range carries.
        const encryptedSecret = await vault.encrypt('clave-tecnica-de-la-resolucion');
        await db.admin.getRepository(FiscalDocumentRange).save({
          organizationId, countryCode: 'CO', documentType: '01', series: 'SETP', startsAt: 1, endsAt: 1_000_000, currentSequence: 0, isActive: true, validUntil: '2020-01-31',
          secretKind: FiscalRangeSecretKind.TECHNICAL_KEY, encryptedSecret, encryptionKeyId: CertificateVaultService.keyIdOf(encryptedSecret),
        });
        await expect(issue('CO', { currencyCode: 'COP', customerFiscalProfile: COLOMBIAN_BUYER })).rejects.toMatchObject({ messageKey: 'einvoicing.authorization_type_type_range_expired_date' });
      }));

    it('refuses to issue at all when the tenant holds no range for the type', () =>
      db.asTenant(organizationId, async () => {
        await expect(issue('CL')).rejects.toMatchObject({ messageKey: 'einvoicing.no_active_authorized_range_document_type' });
      }));

    it('supersedes the previous range rather than deleting it, so past documents stay traceable', () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'CL', documentType: '33', startsAt: 1, endsAt: 10, authorizationCode: 'CAF-A' });
        await register({ countryCode: 'CL', documentType: '33', startsAt: 11, endsAt: 20, authorizationCode: 'CAF-B' });

        const all = await db.uow.getRepository(FiscalDocumentRange).find({ where: { organizationId, countryCode: 'CL', documentType: '33' }, order: { startsAt: 'ASC' } });
        expect(all.map((range) => [range.authorizationCode, range.isActive])).toEqual([['CAF-A', false], ['CAF-B', true]]);
        expect((await issue('CL')).fiscalNumber).toBe('11');
      }));

    it('refuses a document type that belongs to another market', () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'CL', documentType: '33', startsAt: 1, endsAt: 10 });
        await expect(issue('CL', {}, 'E31')).rejects.toMatchObject({ messageKey: 'invoices.document_type_type_does_not_exist' });
        await expect(register({ countryCode: 'CL', documentType: '01', startsAt: 1, endsAt: 10 })).rejects.toMatchObject({
          messageKey: 'einvoicing.range_type_not_in_market_catalogue',
        });
      }));
  });

  describe('registering a range: what used to be checked for one market only', () => {
    it('refuses a range overlapping one registered before, in force or retired', () =>
      db.asTenant(organizationId, async () => {
        await register({ countryCode: 'CL', documentType: '33', startsAt: 1, endsAt: 100 });
        await expect(register({ countryCode: 'CL', documentType: '33', startsAt: 50, endsAt: 150 })).rejects.toMatchObject({ messageKey: 'einvoicing.range_overlaps_registered' });

        await register({ countryCode: 'CL', documentType: '33', startsAt: 101, endsAt: 200 }); // retires 1–100
        // Re-entering the retired range would hand its numbers out again.
        await expect(register({ countryCode: 'CL', documentType: '33', startsAt: 1, endsAt: 100 })).rejects.toMatchObject({ messageKey: 'einvoicing.range_overlaps_registered' });
        // Another series is another numbering.
        await expect(register({ countryCode: 'PE', documentType: '01', series: 'F001', startsAt: 1, endsAt: 100 })).resolves.toBeTruthy();
        await expect(register({ countryCode: 'PE', documentType: '01', series: 'F002', startsAt: 1, endsAt: 100 })).resolves.toBeTruthy();
      }));

    it('refuses a range whose numbers are already on invoices or till receipts', () =>
      db.asTenant(organizationId, async () => {
        await db.admin.query(
          `INSERT INTO "invoices" ("organization_id", "invoiceNumber", "customerName", "issueDate", "dueDate", "subtotal", "tax", "total",
                                   "total_in_base_currency", "version", "customer_id", "fiscal_number", "fiscal_document_type", "fiscal_sequence", "fiscal_series", currency_code)
           VALUES ($1, 'QA-1', 'c', $2, $2, 1, 0, 1, 1, 1, $3, '777', '33', 777, '', 'CLP')`,
          [organizationId, TODAY, customerId],
        );
        await expect(register({ countryCode: 'CL', documentType: '33', startsAt: 700, endsAt: 800 })).rejects.toMatchObject({
          messageKey: 'einvoicing.range_numbers_already_issued',
          params: expect.objectContaining({ count: 1 }),
        });

        await db.admin.query(
          `INSERT INTO "pos_sales" ("organization_id", "terminalId", "fiscal_number", "fiscal_document_type", "fiscal_sequence", "fiscal_series")
           VALUES ($1, 'T1', 'B0200000005', 'B02', 5, '')`,
          [organizationId],
        );
        await expect(register({ countryCode: 'DO', documentType: 'B02', startsAt: 1, endsAt: 10, validUntil: '2027-12-31' })).rejects.toMatchObject({
          messageKey: 'einvoicing.range_numbers_already_issued',
        });
      }));

    it('lets only one of two simultaneous submissions of the same range through', () =>
      db.asTenant(organizationId, async () => {
        // Two submissions by two requests: two units of work racing on two connections.
        const apart = () => db.asTenant(organizationId, () => register({ countryCode: 'CL', documentType: '33', startsAt: 1, endsAt: 100 }));
        const results = await Promise.allSettled([apart(), apart()]);
        expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
        expect(await db.uow.getRepository(FiscalDocumentRange).countBy({ organizationId, countryCode: 'CL', documentType: '33' })).toBe(1);
      }));

    it('reactivates a superseded range by retiring the one in force, but never an exhausted one', () =>
      db.asTenant(organizationId, async () => {
        const first = await register({ countryCode: 'CL', documentType: '33', startsAt: 1, endsAt: 10 });
        const second = await register({ countryCode: 'CL', documentType: '33', startsAt: 11, endsAt: 20 });

        await db.uow.transaction((manager) => ranges.setActive(manager, { organizationId, countryCode: 'CL', rangeId: first.id, isActive: true, today: TODAY }));
        const rows = await db.uow.getRepository(FiscalDocumentRange).find({ where: { organizationId, countryCode: 'CL' }, order: { startsAt: 'ASC' } });
        expect(rows.map((row) => row.isActive)).toEqual([true, false]);

        await db.admin.getRepository(FiscalDocumentRange).update({ id: second.id }, { currentSequence: 20 });
        await expect(
          db.uow.transaction((manager) => ranges.setActive(manager, { organizationId, countryCode: 'CL', rangeId: second.id, isActive: true, today: TODAY })),
        ).rejects.toMatchObject({ messageKey: 'einvoicing.range_exhausted_cannot_reactivate' });
      }));
  });
});
