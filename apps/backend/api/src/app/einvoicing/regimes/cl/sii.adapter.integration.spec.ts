import { ConfigService } from '@nestjs/config';
import type { Repository } from 'typeorm';
import { Customer } from '../../../customers/entities/customer.entity';
import {
  Invoice,
  InvoiceType,
} from '../../../invoices/entities/invoice.entity';
import { buyerSnapshotOf } from '../../../invoices/buyer-snapshot';
import { IssuedFiscalNumbersRegistry } from '../../../contracts/fiscal-records/issued-fiscal-numbers.registry';
import { InvoiceIssuedFiscalNumbers } from '../../../invoices/issued-fiscal-numbers.source';
import { TaxTreatment } from '../../../contracts/tax-calculation/tax-calculation.contract';
import type { AtomicCacheService } from '../../../cache/atomic-cache.service';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../../common/database/testing/integration-db';
import { assignTestTaxId } from '../../../common/database/testing/test-taxpayer';
import { CertificateVaultService } from '../../services/certificate-vault.service';
import { FiscalRangeService } from '../../services/fiscal-range.service';
import {
  FiscalEnvironment,
  FiscalRegimeSettings,
} from '../../entities/fiscal-regime-settings.entity';
import { FiscalDelivery } from '../../entities/fiscal-submission-attempt.entity';
import { SigningCertificate } from '../../entities/signing-certificate.entity';
import type { ProcessFiscalBinding } from '../../services/process-fiscal-binding';
import {
  FiscalRegimeContext,
  RegimeNotConfigured,
  SealedFiscalDocument,
} from '../fiscal-regime.types';
import {
  reversibleTestCipher,
  sharedTokenStore,
} from '../authority-token-store.testing';
import {
  pkcs12Of,
  testSigningCertificate,
} from '../signing-certificate.testing';
import { XmlSignatureService } from '../xml-signature.service';
import { authorisationFile } from './authorised-folios.testing';
import { FakeSii } from './sii-fake-server.testing';
import { SiiAuthService } from './sii-auth.service';
import { SiiConfigService } from './sii-config.service';
import { siiRut } from './sii-rut';
import { SiiSchemaValidatorService } from './sii-schema-validator.service';
import { SiiTransportService } from './sii-transport.service';
import { SiiRegimeAdapter } from './sii.adapter';

/**
 * The SII's adapter, end to end (F-48): the DTE built and sealed from a company's rows in PostgreSQL,
 * sent in a signed envío to a server that reads every request as the SII does
 * (`sii-fake-server.testing.ts`: the seed signature, the multipart form, every signature of the
 * envío), and its verdict asked for and read.
 *
 * What is not the SII's: its decisions — which a test sets on the fake — and the certificate, a
 * self-signed one the SII would not take. What is real: the rows, the CAF and its timbre, both
 * signatures, the schemas, the HTTP exchange and every byte of it.
 */
describeWithDb(
  'SII adapter: the envío, the reconciliation and the verdict',
  () => {
    jest.setTimeout(120_000);
    const siiSchema = new SiiSchemaValidatorService();
    const certificate = testSigningCertificate();
    const signatures = new XmlSignatureService();
    const previousEffects = process.env['EXTERNAL_EFFECTS'];

    let db: AppRoleHarness;
    let sii: FakeSii;
    let vault: CertificateVaultService;
    let ranges: FiscalRangeService;
    let organizationId: string;
    let companyRut: string;
    let customerId: string;

    beforeAll(async () => {
      db = await openAppRoleHarness();
      sii = await FakeSii.start();
      vault = new CertificateVaultService({
        get: (key: string) =>
          key === 'SIGNING_CERT_ENCRYPTION_KEY'
            ? 'clave-de-pruebas-suficientemente-larga'
            : undefined,
      } as unknown as ConfigService);
      const issued = new IssuedFiscalNumbersRegistry();
      new InvoiceIssuedFiscalNumbers(issued).onModuleInit();
      ranges = new FiscalRangeService(vault, issued);
    });

    afterAll(async () => {
      await siiSchema.onModuleDestroy();
      await sii?.close();
      await db?.close();
      if (previousEffects === undefined) delete process.env['EXTERNAL_EFFECTS'];
      else process.env['EXTERNAL_EFFECTS'] = previousEffects;
    });

    afterEach(() => deleteTestOrganizations(db?.admin, organizationId));

    beforeEach(async () => {
      process.env['EXTERNAL_EFFECTS'] = 'fiscal_authority';
      sii.reset();

      organizationId = await createTestOrganization(db.admin, 'Emisor SII', {
        country: 'CL',
        timezone: 'America/Santiago',
        address: 'Av. Providencia 1234',
        city: 'Providencia',
        fiscalProfile: {
          giro: 'Servicios de software',
          codigoActividadEconomica: '620100',
        },
      });
      companyRut = await assignTestTaxId(db.admin, organizationId, {
        country: 'CL',
      });
      const customer = await db.admin.getRepository(Customer).save(
        db.uow.getRepository(Customer).create({
          organizationId,
          companyName: 'Comercial Ñuñoa Ltda.',
          email: `comprador-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.test`,
          taxId: '770123456',
          identityDocumentTypeCode: 'RUT',
          identityDocumentCountry: 'CL',
          taxpayerKind: 'company',
          fiscalProfile: { giro: 'Comercio al por mayor' },
          address: 'Av. Brasil 1234',
          city: 'Valparaíso',
        } as unknown as Customer),
      );
      customerId = customer.id;
      // Registered as the settings screen registers one: as the company, under its row security.
      await db.asTenant(organizationId, () =>
        db.uow.transaction((manager) =>
          ranges.register(manager, {
            today: '2026-09-07',
            organizationId,
            countryCode: 'CL',
            documentType: '33',
            startsAt: 1,
            endsAt: 100,
            secret: authorisationFile({
              rut: siiRut(companyRut) as string,
              documentType: '33',
              from: 1,
              to: 100,
            }).xml,
          }),
        ),
      );
      await db.admin.getRepository(FiscalRegimeSettings).save(
        db.uow.getRepository(FiscalRegimeSettings).create({
          organizationId,
          countryCode: 'CL',
          environment: FiscalEnvironment.CERTIFICATION,
          issuerResolutionNumber: 80,
          issuerResolutionDate: '2014-08-22',
        }),
      );
      // The company's own certificate, its holder recorded at upload as `assessCertificate` records it.
      await db.admin.getRepository(SigningCertificate).save(
        db.uow.getRepository(SigningCertificate).create({
          organizationId,
          regime: 'SII',
          alias: 'SII pruebas',
          isActive: true,
          encryptedPfx: await vault.encrypt(pkcs12Of(certificate, 'clave')),
          encryptedPassword: await vault.encrypt('clave'),
          holderTaxId: companyRut,
          holderKind: 'company',
        }),
      );
    });

    /** The adapter as the module wires it, its client pointed at the fake by the development override. */
    const adapter = () => {
      const config = new SiiConfigService(
        new ConfigService({
          EINVOICE_CL_BASE_URL: sii.baseUrl,
          EINVOICE_TIMEOUT_MS: '3000',
        }),
        db.uow.getRepository(
          FiscalRegimeSettings,
        ) as unknown as Repository<FiscalRegimeSettings>,
        {
          enabled: () => false,
          serves: async () => false,
        } as unknown as ProcessFiscalBinding,
      );
      const transport = new SiiTransportService(config);
      const store = sharedTokenStore();
      const auth = new SiiAuthService(
        config,
        transport,
        signatures,
        store.cache as never,
        store.atomic as unknown as AtomicCacheService,
        reversibleTestCipher,
      );
      return new SiiRegimeAdapter(
        vault,
        signatures,
        ranges,
        siiSchema,
        auth,
        transport,
        config,
      );
    };

    const invoice = (): Invoice =>
      ({
        id: '00000000-0000-0000-0000-000000000000',
        organizationId,
        customerId,
        type: InvoiceType.INVOICE,
        issueDate: '2026-09-07',
        invoiceNumber: 'FAC-7',
        fiscalNumber: '7',
        fiscalDocumentType: '33',
        fiscalSequence: 7,
        fiscalSeries: '',
        currencyCode: 'CLP',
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
      }) as unknown as Invoice;

    const contextFor = async (
      run: Partial<FiscalRegimeContext> = {},
    ): Promise<FiscalRegimeContext> => {
      const buyer = buyerSnapshotOf(
        await db.admin
          .getRepository(Customer)
          .findOneByOrFail({ id: customerId }),
      );
      return {
        invoice: { ...invoice(), ...buyer } as Invoice,
        organizationId,
        manager: db.manager(),
        attempt: 1,
        ...run,
      };
    };

    /** The DTE as the outbox seals it once: built, signed, checked against the SII's schema. */
    const sealedDte = async (): Promise<SealedFiscalDocument> => {
      const regime = adapter();
      const context = await contextFor();
      return regime.seal(
        await regime.build(context),
        await regime.loadCertificate(context),
      );
    };

    it('sends the DTE in an envío the SII receives and verifies, and asks its verdict by the TRACKID', () =>
      db.asTenant(organizationId, async () => {
        const dte = await sealedDte();
        const sent = await adapter().transmit(dte, await contextFor());

        expect(sent).toMatchObject({
          status: 'PENDING',
          delivery: FiscalDelivery.DELIVERED,
          trackingId: sii.envios.at(-1)?.trackId,
        });
        const envio = sii.envios.at(-1);
        // The DTE character for character inside the envío, whose carátula names who sends and by what resolution.
        expect(envio?.xml).toContain(
          dte.payload
            .replace('<?xml version="1.0" encoding="ISO-8859-1"?>\n', '')
            .trimEnd(),
        );
        expect(envio?.xml).toContain(
          `<RutEnvia>${siiRut(companyRut)}</RutEnvia>`,
        );
        expect(envio?.xml).toContain(
          '<FchResol>2014-08-22</FchResol>\n<NroResol>80</NroResol>',
        );
        expect(envio).toMatchObject({
          senderRut: siiRut(companyRut),
          companyRut: siiRut(companyRut),
          fileName: 'EnvioDTE-33-7.xml',
        });
        expect(
          await siiSchema.violations(envio?.xml as string, 'EnvioDTE_v10.xsd'),
        ).toEqual([]);

        const verdict = await adapter().checkStatus(
          sent.trackingId as string,
          await contextFor({ sealed: dte }),
        );
        expect(verdict).toMatchObject({
          status: 'ACCEPTED',
          trackingId: sent.trackingId,
        });
      }));

    it('asks before resending what may have reached the SII, and adopts the DTE it holds rather than send it twice', () =>
      db.asTenant(organizationId, async () => {
        const dte = await sealedDte();
        sii.dropNextUploadAfterStoring = true;
        const lost = await adapter().transmit(dte, await contextFor());
        expect(lost).toMatchObject({
          status: 'UNKNOWN',
          delivery: FiscalDelivery.UNKNOWN,
          notice: { messageKey: 'einvoicing.cl.send_outcome_unknown' },
        });

        const stored = sii.envios.length;
        const retried = await adapter().transmit(
          dte,
          await contextFor({ attempt: 2, priorDelivery: 'POSSIBLY_DELIVERED' }),
        );
        expect(retried).toMatchObject({
          status: 'ACCEPTED',
          delivery: FiscalDelivery.NOT_DELIVERED,
          notice: {
            messageKey: 'einvoicing.cl.adopted_existing_document',
            params: { state: 'DOK' },
          },
        });
        expect(sii.envios.length).toBe(stored);
        expect(sii.calls.at(-1)?.params).toMatchObject({
          TipoDte: '33',
          FolioDte: '7',
          FechaEmisionDte: '07092026',
          MontoDte: '119000',
        });
      }));

    it('sends on the SII’s conclusive «not received», and keeps the answer as evidence', () =>
      db.asTenant(organizationId, async () => {
        const sent = await adapter().transmit(
          await sealedDte(),
          await contextFor({ attempt: 2, priorDelivery: 'POSSIBLY_DELIVERED' }),
        );
        expect(sent).toMatchObject({
          status: 'PENDING',
          evidence: {
            lookup: { service: 'QueryEstDte', answered: true, estado: 'FAU' },
          },
        });
      }));

    it('reads a rejection of a folio the SII already holds — from an envío whose answer was lost — as that document, adopted', () =>
      db.asTenant(organizationId, async () => {
        const dte = await sealedDte();
        // The first envío is filed and its answer lost; the SII has not processed it when it is asked,
        // so it answers «not received», and the DTE is sent again.
        sii.holdProcessing = true;
        sii.dropNextUploadAfterStoring = true;
        await adapter().transmit(dte, await contextFor());
        const second = await adapter().transmit(
          dte,
          await contextFor({ attempt: 2, priorDelivery: 'POSSIBLY_DELIVERED' }),
        );
        expect(second.status).toBe('PENDING');
        // Then it processes both: the first DTE accepted, the second rejected as a folio it holds.
        sii.processPending();

        const verdict = await adapter().checkStatus(
          second.trackingId as string,
          await contextFor({ sealed: dte }),
        );
        expect(verdict).toMatchObject({
          status: 'ACCEPTED',
          notice: {
            messageKey: 'einvoicing.cl.adopted_existing_document',
            params: { state: 'DOK' },
          },
          evidence: {
            status: { estado: 'EPR', counts: { rechazados: 1 } },
            confirmation: { service: 'QueryEstDte', estado: 'DOK' },
          },
        });
      }));

    it('records a DTE the SII rejected as a rejection that did not spend its folio', () =>
      db.asTenant(organizationId, async () => {
        const dte = await sealedDte();
        sii.rejectNext = true;
        const sent = await adapter().transmit(dte, await contextFor());
        const verdict = await adapter().checkStatus(
          sent.trackingId as string,
          await contextFor({ sealed: dte }),
        );
        expect(verdict).toMatchObject({
          status: 'REJECTED',
          trackingId: sent.trackingId,
          sequenceConsumed: false,
          notice: {
            messageKey: 'einvoicing.cl.document_rejected',
            params: { trackingId: sent.trackingId },
          },
        });
      }));

    it.each([
      ['RSC', 'Rechazado por Error en Schema', undefined],
      [
        'RFR',
        'Rechazado por Error en Firma',
        'einvoicing.cl.envio_signature_rejected',
      ],
      [
        'RCT',
        'Rechazado por Error en Carátula',
        'einvoicing.cl.caratula_rejected',
      ],
    ])(
      'records an envío rejected before its DTE were reviewed (%s) with the SII’s words, its folio unspent',
      (estado, glosa, messageKey) =>
        db.asTenant(organizationId, async () => {
          const dte = await sealedDte();
          const sent = await adapter().transmit(dte, await contextFor());
          sii.verdictOf = () => ({ estado, glosa });
          const verdict = await adapter().checkStatus(
            sent.trackingId as string,
            await contextFor({ sealed: dte }),
          );
          expect(verdict).toMatchObject({
            status: 'REJECTED',
            messages: [glosa],
            sequenceConsumed: false,
          });
          expect(verdict.notice?.messageKey).toBe(messageKey);
        }),
    );

    it('is pending while the SII reviews the envío, and a TRACKID it does not know is a person’s to look at', () =>
      db.asTenant(organizationId, async () => {
        const dte = await sealedDte();
        sii.holdProcessing = true;
        const sent = await adapter().transmit(dte, await contextFor());
        expect(
          (
            await adapter().checkStatus(
              sent.trackingId as string,
              await contextFor({ sealed: dte }),
            )
          ).status,
        ).toBe('PENDING');

        const unknown = await adapter().checkStatus(
          '999999',
          await contextFor({ sealed: dte }),
        );
        expect(unknown).toMatchObject({
          status: 'UNKNOWN',
          requiresReview: true,
          notice: { messageKey: 'einvoicing.cl.tracking_id_not_found' },
        });
      }));

    it.each<[number, Record<string, unknown>]>([
      [
        1,
        {
          status: 'NOT_CONFIGURED',
          credentialsRefused: true,
          notice: { messageKey: 'einvoicing.cl.sender_not_authorized' },
        },
      ],
      [
        6,
        {
          status: 'NOT_CONFIGURED',
          credentialsRefused: true,
          notice: { messageKey: 'einvoicing.cl.company_not_authorized' },
        },
      ],
      [
        8,
        {
          status: 'NOT_CONFIGURED',
          credentialsRefused: true,
          notice: { messageKey: 'einvoicing.cl.envelope_signature_refused' },
        },
      ],
      [
        3,
        {
          status: 'CONTINGENCY',
          delivery: FiscalDelivery.NOT_DELIVERED,
          notice: {
            messageKey: 'einvoicing.cl.upload_incomplete',
            params: { status: 3 },
          },
        },
      ],
      [
        9,
        {
          status: 'CONTINGENCY',
          delivery: FiscalDelivery.NOT_DELIVERED,
          notice: { messageKey: 'einvoicing.cl.reception_blocked' },
        },
      ],
      [
        7,
        {
          status: 'REJECTED',
          sequenceConsumed: false,
          messages: ['LSX-00213: only 0 occurrences of particle "sequence"'],
        },
      ],
      [
        99,
        {
          status: 'UNKNOWN',
          delivery: FiscalDelivery.DELIVERED,
          notice: {
            messageKey: 'einvoicing.cl.upload_outcome_unknown',
            params: { status: 99 },
          },
        },
      ],
    ])('reads DTEUpload STATUS %i for what it says', (status, expected) =>
      db.asTenant(organizationId, async () => {
        const dte = await sealedDte();
        sii.nextUploadStatus = status;
        expect(await adapter().transmit(dte, await contextFor())).toMatchObject(
          expected,
        );
      }),
    );

    it('refuses the credentials with the SII’s words, and sends nothing', () =>
      db.asTenant(organizationId, async () => {
        const dte = await sealedDte();
        sii.tokenState = '-07';
        const uploads = sii.envios.length;
        expect(await adapter().transmit(dte, await contextFor())).toMatchObject(
          {
            status: 'NOT_CONFIGURED',
            credentialsRefused: true,
            messages: ['Estado -07'],
            notice: {
              messageKey: 'einvoicing.cl.authority_refused_credentials',
            },
          },
        );
        expect(sii.envios.length).toBe(uploads);
      }));

    it('sends nothing, and says so, when this process may not talk to an authority', () =>
      db.asTenant(organizationId, async () => {
        const dte = await sealedDte();
        process.env['EXTERNAL_EFFECTS'] = 'none';
        const asked = sii.calls.length;
        expect(await adapter().transmit(dte, await contextFor())).toMatchObject(
          {
            status: 'CONTINGENCY',
            delivery: FiscalDelivery.NOT_DELIVERED,
            notice: {
              messageKey: 'einvoicing.transport.authority_not_contacted',
            },
          },
        );
        expect(sii.calls.length).toBe(asked);
      }));

    it('is configured by a certificate and the company’s resolution, and without the resolution sends nothing', () =>
      db.asTenant(organizationId, async () => {
        const dte = await sealedDte();
        expect(
          await adapter().isTransmissionConfigured({
            organizationId,
            manager: db.manager(),
          }),
        ).toBe(true);

        await db.admin
          .getRepository(FiscalRegimeSettings)
          .update(
            { organizationId, countryCode: 'CL' },
            { issuerResolutionNumber: null, issuerResolutionDate: null },
          );
        expect(
          await adapter().isTransmissionConfigured({
            organizationId,
            manager: db.manager(),
          }),
        ).toBe(false);
        const asked = sii.calls.length;
        await expect(
          adapter().transmit(dte, await contextFor()),
        ).rejects.toBeInstanceOf(RegimeNotConfigured);
        await expect(
          adapter().transmit(dte, await contextFor()),
        ).rejects.toMatchObject({
          missing: 'einvoicing.missing.cl.issuer_resolution',
        });
        expect(sii.calls.length).toBe(asked);
      }));

    it('says where it sends and how long an exchange may take', () =>
      db.asTenant(organizationId, async () => {
        expect(await adapter().effectiveEnvironment(organizationId)).toBe(
          FiscalEnvironment.CERTIFICATION,
        );
        expect(adapter().maxExchangeMs()).toBe(
          3000 * 7 + SiiAuthService.HANDSHAKE_LOCK_MS,
        );
        expect(adapter().isAuthorityHandle('1000000001')).toBe(true);
        expect(adapter().isAuthorityHandle('33-7')).toBe(false);
      }));
  },
);
