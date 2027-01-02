import { readFileSync } from 'fs';
import { join } from 'path';
import {
  AppRoleHarness,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
  purgeFiscalRecords,
} from '../../../common/database/testing/integration-db';
import { createTestTaxpayer, uniqueTestTaxId } from '../../../common/database/testing/test-taxpayer';
import { testSigningCertificate } from '../../../common/testing/test-signing-certificate';
import { CertificateVaultService, LoadedCertificate } from '../../services/certificate-vault.service';
import { SigningCertificate } from '../../entities/signing-certificate.entity';
import {
  ReceivedFiscalDocument,
  ReceivedFiscalDocumentKind,
  ReceivedFiscalDocumentStatus,
} from '../../entities/received-fiscal-document.entity';
import { DgiiEventXmlBuilder } from './dgii-event-xml.builder';
import { DgiiReceptorService } from './dgii-receptor.service';
import { DgiiSchemaValidatorService } from './dgii-schema-validator.service';
import { EcfSignerService } from './ecf-signer.service';
import { EcfBuildContext, EcfXmlBuilderService } from './ecf-xml-builder.service';
import { FiscalRegimeSettings } from '../../entities/fiscal-regime-settings.entity';
import { DgiiReceptorAuthService } from './dgii-receptor-auth.service';

/**
 * The company as an electronic receptor (audit 2026-12-10, C-04), against a real PostgreSQL, the
 * DGII's own XSD and real signatures made with the PKCS#12 fixtures a developer uploads.
 *
 * A supplier (RNC 131190316) sends the tenant (an RNC drawn for the run) an e-CF; the tenant must answer
 * with a signed ARECF whose Estado and motive say what happened, and keep what it received.
 */
describeWithDb('the DGII receptor: Recepción and Aprobación comercial', () => {
  jest.setTimeout(120_000);

  const FIXTURES = join(__dirname, '../../../../../../../../tools/fixtures/signing-certificates');
  const PASSWORD = 'virtex-pruebas';
  // The company's RNC is drawn for this run, and its certificate made for it: the RNC of a file on
  // disk was shared with another suite, which then could not run at once (`UQ_organizations_tax_id_country`).
  // The supplier and the other parties are counterparties, no company of the database: their files stay.
  const RECEPTOR = uniqueTestTaxId('DO');
  const SUPPLIER = '131190316';

  const vault = new CertificateVaultService({
    get: (key: string) => (key === 'SIGNING_CERT_ENCRYPTION_KEY' ? 'clave-de-prueba-para-certificados' : undefined),
  } as never);
  const signer = new EcfSignerService();
  const schema = new DgiiSchemaValidatorService();
  const builder = new EcfXmlBuilderService();
  const pfx = (rnc: string) => readFileSync(join(FIXTURES, `test-ecf-do-${rnc}.p12`));
  const supplierKey: LoadedCertificate = vault.parsePkcs12(pfx(SUPPLIER), PASSWORD);
  const receptorPfx = testSigningCertificate({ country: 'DO', taxId: RECEPTOR, name: 'Receptor de Prueba SRL', password: PASSWORD });

  const config = {
    get: (key: string) => ({ API_PUBLIC_URL: 'https://erp.example.do/api/v1/', API_PREFIX: 'api/v1' } as Record<string, string>)[key],
    getOrThrow: (key: string) => {
      if (key !== 'JWT_SECRET') throw new Error(key);
      return 'secreto-de-prueba-para-tokens-de-receptor-0123456789';
    },
  };
  const claimed = new Set<string>();
  const cache = { claimOnce: async (key: string) => (claimed.has(key) ? false : (claimed.add(key), true)) };
  const authentication = new DgiiReceptorAuthService(config as never, signer, cache as never);

  const announced = jest.fn();
  let db: AppRoleHarness;
  let service: DgiiReceptorService;
  let organizationId: string;
  let sequence = 0;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    service = new DgiiReceptorService(
      db.uow.getRepository(ReceivedFiscalDocument),
      db.uow.getRepository(SigningCertificate),
      db.uow.getRepository('Invoice') as never,
      db.uow.getRepository(FiscalRegimeSettings),
      authentication,
      vault,
      signer,
      new DgiiEventXmlBuilder(),
      schema,
      db.uow,
      config as never,
      { emit: announced } as never,
    );
  });

  afterAll(async () => {
    await db?.close();
  });

  beforeEach(async () => {
    announced.mockReset();
    ({ id: organizationId } = await createTestTaxpayer(db.admin, 'QA-RECEPTOR', { taxId: RECEPTOR }));
    await db.admin.query(`UPDATE "organizations" SET "timezone" = 'America/Santo_Domingo' WHERE "id" = $1`, [organizationId]);
    await db.admin.getRepository(SigningCertificate).save({
      organizationId,
      regime: 'DGII',
      alias: 'Receptor de prueba',
      // Issued to the receptor's RNC, as the upload reads it from the certificate (L-16).
      holderTaxId: RECEPTOR,
      holderKind: 'company',
      encryptedPfx: await vault.encrypt(receptorPfx),
      encryptedPassword: await vault.encrypt(PASSWORD),
      isActive: true,
      notAfter: new Date(Date.now() + 86_400_000),
    } as Partial<SigningCertificate>);
  });

  afterEach(async () => {
    await purgeFiscalRecords(db.admin, [['DELETE FROM fiscal_submissions WHERE organization_id = $1', [organizationId]]]);
    await deleteTestOrganizations(db.admin, organizationId);
  });

  /** An E31 the supplier issued to `buyer`, signed with the supplier's certificate. */
  const supplierEcf = (buyer = RECEPTOR, overrides: Partial<EcfBuildContext> = {}): string => {
    const eNCF = `E31${String(++sequence + (Date.now() % 1_000_000) * 100).padStart(10, '0')}`;
    const xml = builder.build({
      tipoECF: '31',
      eNCF,
      fechaVencimientoSecuencia: '31-12-2027',
      tipoIngresos: '01',
      tipoPago: '1',
      formasPago: [{ forma: '01', monto: 1180 }],
      fechaEmision: '09-11-2026',
      fechaHoraFirma: '09-11-2026 10:15:00',
      emisor: { rnc: SUPPLIER, razonSocial: 'Proveedor de Prueba SRL', direccion: 'Av. Churchill 1', provincia: '320000', municipio: '320100' },
      comprador: { rnc: buyer, razonSocial: 'Receptor de Prueba SRL' },
      items: [{ nombre: 'Mercancía', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 1000, itbisTasa: 0.18 }],
      ...overrides,
    });
    return signer.sign(xml, supplierKey, 'ECF');
  };

  const tag = (xml: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1];
  const rows = () => db.admin.getRepository(ReceivedFiscalDocument).find({ where: { organizationId }, order: { receivedAt: 'ASC' } });

  it('acknowledges a valid e-CF with Estado 0, signed and conforming to ARECF v1.0.xsd, and keeps it', () =>
    db.asTenant(organizationId, async () => {
      const ecf = supplierEcf();
      const ack = await service.receiveEcf(RECEPTOR, ecf);

      expect(await schema.validate(ack, 'ARECF v1.0.xsd')).toEqual([]);
      expect(signer.verify(ack)).toBe(true);
      expect(tag(ack, 'Estado')).toBe('0');
      expect(ack).not.toContain('CodigoMotivoNoRecibido');
      expect(tag(ack, 'RNCEmisor')).toBe(SUPPLIER);
      expect(tag(ack, 'RNCComprador')).toBe(RECEPTOR);
      expect(tag(ack, 'eNCF')).toBe(tag(ecf, 'eNCF'));

      const [row] = await rows();
      expect(row).toMatchObject({
        kind: ReceivedFiscalDocumentKind.FISCAL_DOCUMENT,
        status: ReceivedFiscalDocumentStatus.RECEIVED,
        issuerTaxId: SUPPLIER,
        documentNumber: tag(ecf, 'eNCF'),
        documentType: '31',
        issueDate: '2026-11-09',
        total: '1180.00',
        payload: ecf,
        acknowledgement: ack,
      });
    }));

  it('keeps the name the issuer gives itself, so a supplier not recorded yet is named (QA-16)', () =>
    db.asTenant(organizationId, async () => {
      await service.receiveEcf(
        RECEPTOR,
        supplierEcf(RECEPTOR, { emisor: { rnc: SUPPLIER, razonSocial: 'Ferretería Pérez & Hijos', direccion: 'Av. Churchill 1', provincia: '320000', municipio: '320100' } }),
      );
      expect((await rows())[0]).toMatchObject({ issuerTaxId: SUPPLIER, issuerName: 'Ferretería Pérez & Hijos' });
    }));

  it('lists what the company received, of one kind or of all, a page at a time and none twice', () =>
    db.asTenant(organizationId, async () => {
      const ecf = supplierEcf();
      for (let copy = 0; copy < 3; copy++) await service.receiveEcf(RECEPTOR, ecf);
      const stored = (await rows()).map((row) => row.id).sort();
      const read: string[] = [];
      for (let cursor: string | null | undefined; cursor !== null; ) {
        const page = await service.list(organizationId, { limit: 1, cursor });
        expect(page.items.length).toBeLessThanOrEqual(1);
        read.push(...page.items.map((row) => row.id));
        cursor = page.nextCursor;
      }
      expect(stored).toHaveLength(3);
      expect(read.sort()).toEqual(stored);
      expect((await service.list(organizationId, { kind: ReceivedFiscalDocumentKind.COMMERCIAL_APPROVAL })).items).toEqual([]);
    }));

  it('answers a second copy «envío duplicado» (motive 3) and keeps the first as received', () =>
    db.asTenant(organizationId, async () => {
      const ecf = supplierEcf();
      await service.receiveEcf(RECEPTOR, ecf);
      const again = await service.receiveEcf(RECEPTOR, ecf);

      expect([tag(again, 'Estado'), tag(again, 'CodigoMotivoNoRecibido')]).toEqual(['1', '3']);
      expect((await rows()).map((r) => [r.status, r.reasonCode])).toEqual([
        [ReceivedFiscalDocumentStatus.RECEIVED, null],
        [ReceivedFiscalDocumentStatus.NOT_RECEIVED, 3],
      ]);
    }));

  /**
   * R-23: a document type declared in the prolog rides outside what the signature covers, so an
   * authentic e-CF carrying one was received, kept and acknowledged — and handed, declaration and
   * all, to three parsers. Refused before any of them reads it; nothing is kept, no acuse signed.
   */
  it('refuses, before reading it, an authentic e-CF that declares a document type or an entity', () =>
    db.asTenant(organizationId, async () => {
      const authentic = supplierEcf();
      const declared = authentic.replace(/^(<\?xml[^>]*\?>)/, '$1<!DOCTYPE ECF [<!ENTITY lol "lol">]>');
      expect(declared).not.toBe(authentic);
      await expect(service.receiveEcf(RECEPTOR, declared)).rejects.toMatchObject({ messageKey: 'einvoicing.do.received_document_declares_doctype' });
      const external = authentic.replace(/^(<\?xml[^>]*\?>)/, '$1<!DOCTYPE ECF SYSTEM "file:///etc/passwd">');
      await expect(service.receiveEcf(RECEPTOR, external)).rejects.toMatchObject({ messageKey: 'einvoicing.do.received_document_declares_doctype' });
      await expect(service.receiveCommercialApproval(RECEPTOR, declared)).rejects.toMatchObject({
        messageKey: 'einvoicing.do.received_document_declares_doctype',
      });
      await expect(service.authenticate(RECEPTOR, declared)).rejects.toMatchObject({ messageKey: 'einvoicing.do.received_document_declares_doctype' });
      expect(await rows()).toEqual([]);
      // The same document without the declaration is received as ever.
      expect(tag(await service.receiveEcf(RECEPTOR, authentic), 'Estado')).toBe('0');
    }));

  it('refuses a document altered after it was signed (motive 2)', () =>
    db.asTenant(organizationId, async () => {
      const forged = supplierEcf().replace('<MontoTotal>1180.00</MontoTotal>', '<MontoTotal>118.00</MontoTotal>');
      const ack = await service.receiveEcf(RECEPTOR, forged);
      expect([tag(ack, 'Estado'), tag(ack, 'CodigoMotivoNoRecibido')]).toEqual(['1', '2']);
    }));

  it('refuses an e-CF addressed to another buyer (motive 4)', () =>
    db.asTenant(organizationId, async () => {
      const ack = await service.receiveEcf(RECEPTOR, supplierEcf('130456781'));
      expect([tag(ack, 'Estado'), tag(ack, 'CodigoMotivoNoRecibido')]).toEqual(['1', '4']);
    }));

  it('refuses an e-CF its own schema rejects, even well signed (motive 1)', () =>
    db.asTenant(organizationId, async () => {
      const unsigned = builder
        .build({
          tipoECF: '31', eNCF: 'E310000099999', fechaVencimientoSecuencia: '31-12-2027', tipoIngresos: '01', tipoPago: '1',
          fechaEmision: '09-11-2026', fechaHoraFirma: '09-11-2026 10:15:00', emisor: { rnc: SUPPLIER, razonSocial: 'P', direccion: 'D' },
          comprador: { rnc: RECEPTOR, razonSocial: 'R' },
          items: [{ nombre: 'X', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 1, itbisTasa: 0.18 }],
        })
        .replace('<TipoIngresos>01</TipoIngresos>', '<TipoIngresos>99</TipoIngresos>');
      const ack = await service.receiveEcf(RECEPTOR, signer.sign(unsigned, supplierKey, 'ECF'));
      expect([tag(ack, 'Estado'), tag(ack, 'CodigoMotivoNoRecibido')]).toEqual(['1', '1']);
    }));

  describe('who signed (audit 2026-12-12, H-02)', () => {
    const signedWith = (rnc: string) => {
      const key = vault.parsePkcs12(readFileSync(join(FIXTURES, `test-ecf-do-${rnc}.p12`)), PASSWORD);
      // The same document, its signature replaced by one made with another holder's key.
      const plain = supplierEcf().replace(/<(?:[\w-]+:)?Signature\b[\s\S]*<\/(?:[\w-]+:)?Signature>/, '');
      return signer.sign(plain, key, 'ECF');
    };

    it('refuses an e-CF «from» the supplier signed with another company’s certificate (motive 2)', () =>
      db.asTenant(organizationId, async () => {
        const impostor = signedWith('130456781');
        expect(signer.verify(impostor)).toBe(true); // the signature itself holds…
        const ack = await service.receiveEcf(RECEPTOR, impostor);
        expect([tag(ack, 'Estado'), tag(ack, 'CodigoMotivoNoRecibido')]).toEqual(['1', '2']); // …the signer does not
      }));

    it('accepts one signed by a natural person, the representative the DGII allows, and says who signed', () =>
      db.asTenant(organizationId, async () => {
        const ack = await service.receiveEcf(RECEPTOR, signedWith('persona-00112345673'));
        expect(tag(ack, 'Estado')).toBe('0');
        // The certificate does not prove the delegation; the authority is asked before a purchase (H-04).
        expect(await rows()).toEqual([expect.objectContaining({ signerTaxId: '00112345673', signerVerified: false })]);
      }));

    it('records the issuer as the verified signer of one signed with its own certificate', () =>
      db.asTenant(organizationId, async () => {
        await service.receiveEcf(RECEPTOR, supplierEcf());
        expect(await rows()).toEqual([expect.objectContaining({ signerTaxId: SUPPLIER, signerVerified: true })]);
      }));

    it('refuses, with a trust store configured, a certificate no authorised provider issued', () =>
      db.asTenant(organizationId, async () => {
        const { writeFileSync, mkdtempSync } = await import('fs');
        const { tmpdir } = await import('os');
        const bundle = join(mkdtempSync(join(tmpdir(), 'anchors-')), 'do.pem');
        // An anchor that issued neither fixture: the supplier's self-signed certificate cannot chain to it.
        writeFileSync(bundle, vault.parsePkcs12(receptorPfx, PASSWORD).certificatePem);
        const anchored = new DgiiReceptorService(
          db.uow.getRepository(ReceivedFiscalDocument),
          db.uow.getRepository(SigningCertificate),
          db.uow.getRepository('Invoice') as never,
          db.uow.getRepository(FiscalRegimeSettings),
          authentication,
          vault,
          signer,
          new DgiiEventXmlBuilder(),
          schema,
          db.uow,
          { ...config, get: (key: string) => (key === 'SIGNING_TRUSTED_CA_BUNDLE_DO' ? bundle : config.get(key)) } as never,
          { emit: announced } as never,
        );
        const ack = await anchored.receiveEcf(RECEPTOR, supplierEcf());
        expect([tag(ack, 'Estado'), tag(ack, 'CodigoMotivoNoRecibido')]).toEqual(['1', '2']);
      }));
  });

  it('is not found for an RNC with no active receptor', () =>
    db.asTenant(organizationId, async () => {
      await expect(service.receiveEcf('130000001', supplierEcf())).rejects.toMatchObject({ messageKey: 'einvoicing.do.receptor_not_found' });
    }));

  describe('Aprobación comercial', () => {
    const approval = (rncEmisor: string, eNCF = 'E310000000077') => {
      const xml = new DgiiEventXmlBuilder().buildCommercialApproval({
        rncEmisor,
        rncComprador: SUPPLIER,
        eNCF,
        fechaEmision: '09-11-2026',
        montoTotal: 1180,
        estado: '2',
        detalleMotivoRechazo: 'Mercancía no recibida',
        fechaHoraAprobacion: '10-11-2026 09:00:00',
      });
      return signer.sign(xml, supplierKey, 'ACECF');
    };

    it('refuses a verdict on another issuer’s document', () =>
      db.asTenant(organizationId, async () => {
        await expect(service.receiveCommercialApproval(RECEPTOR, approval('130456781'))).rejects.toMatchObject({
          messageKey: 'einvoicing.do.commercial_approval_not_for_this_issuer',
        });
      }));

    it('refuses a verdict on a document this company never issued', () =>
      db.asTenant(organizationId, async () => {
        await expect(service.receiveCommercialApproval(RECEPTOR, approval(RECEPTOR))).rejects.toMatchObject({
          messageKey: 'einvoicing.do.commercial_approval_unknown_document',
        });
      }));

    it('refuses a verdict signed by anyone but the buyer it names', () =>
      db.asTenant(organizationId, async () => {
        const xml = new DgiiEventXmlBuilder().buildCommercialApproval({
          rncEmisor: RECEPTOR,
          rncComprador: SUPPLIER,
          eNCF: 'E310000000078',
          fechaEmision: '09-11-2026',
          montoTotal: 1180,
          estado: '1',
          fechaHoraAprobacion: '10-11-2026 09:00:00',
        });
        const other = vault.parsePkcs12(readFileSync(join(FIXTURES, 'test-ecf-do-130456781.p12')), PASSWORD);
        await expect(service.receiveCommercialApproval(RECEPTOR, signer.sign(xml, other, 'ACECF'))).rejects.toMatchObject({
          messageKey: 'einvoicing.do.received_document_signer_not_counterparty',
        });
      }));

    it('keeps a verdict signed by a natural person as unverified, and never in place of the buyer’s own', () =>
      db.asTenant(organizationId, async () => {
        const eNCF = 'E310000000079';
        const [{ id: customerId }] = await db.admin.query(
          `INSERT INTO customers ("companyName", organization_id, "taxId", identity_document_type_code, identity_document_country)
           VALUES ('Comprador QA', $1, $2, 'RNC', 'DO') RETURNING id`,
          [organizationId, SUPPLIER],
        );
        await db.admin.query(
          `INSERT INTO invoices (organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate", subtotal, tax, total,
                                 total_in_base_currency, version, customer_id, status, fiscal_number, fiscal_document_type, issued_at, currency_code)
           VALUES ($1, 'QA-ACECF-1', 'Comprador QA', '2026-11-09', '2026-11-09', 1000, 180, 1180, 1180, 1, $2, 'Pending', $3, 'E31', now(), 'DOP')`,
          [organizationId, customerId, eNCF],
        );
        const verdict = (estado: '1' | '2', key: Parameters<typeof signer.sign>[1]) =>
          signer.sign(
            new DgiiEventXmlBuilder().buildCommercialApproval({
              rncEmisor: RECEPTOR,
              rncComprador: SUPPLIER,
              eNCF,
              fechaEmision: '09-11-2026',
              montoTotal: 1180,
              estado,
              ...(estado === '2' ? { detalleMotivoRechazo: 'Mercancía no recibida' } : {}),
              fechaHoraAprobacion: '10-11-2026 09:00:00',
            }),
            key,
            'ACECF',
          );
        const stranger = vault.parsePkcs12(readFileSync(join(FIXTURES, 'test-ecf-do-persona-00112345673.p12')), PASSWORD);

        // Anyone holding a person's certificate can sign; that alone does not speak for the buyer.
        await service.receiveCommercialApproval(RECEPTOR, verdict('2', stranger));
        // The buyer's own verdict, arriving after, is kept — not discarded as a duplicate…
        await service.receiveCommercialApproval(RECEPTOR, verdict('1', supplierKey));
        // …and is the one that counts: sent again, it is not kept twice.
        await service.receiveCommercialApproval(RECEPTOR, verdict('1', supplierKey));

        const approvals = (await rows()).filter((row) => row.kind === ReceivedFiscalDocumentKind.COMMERCIAL_APPROVAL);
        expect(approvals).toEqual([
          expect.objectContaining({ status: 'REJECTED', signerTaxId: '00112345673', signerVerified: false }),
          expect.objectContaining({ status: 'ACCEPTED', signerTaxId: SUPPLIER, signerVerified: true }),
        ]);
      }));

    /** A till's e-CF, filed and accepted: a sale has no invoice, and its payload is what it stated. */
    const soldAtTill = async (eNCF: string, { buyer = SUPPLIER, total = '1180.00' } = {}) => {
      const payload =
        `<ECF><Encabezado><IdDoc><TipoeCF>31</TipoeCF><eNCF>${eNCF}</eNCF></IdDoc><Emisor><RNCEmisor>${RECEPTOR}</RNCEmisor>` +
        `<FechaEmision>09-11-2026</FechaEmision></Emisor><Comprador><RNCComprador>${buyer}</RNCComprador>` +
        `<RazonSocialComprador>Colmado Pérez &amp; Hijos</RazonSocialComprador></Comprador>` +
        `<Totales><MontoTotal>${total}</MontoTotal></Totales></Encabezado></ECF>`;
      await db.admin.transaction(async (manager) => {
        // The sale itself is the till's: only the filing of its document matters here.
        await manager.query(`SET LOCAL session_replication_role = replica`);
        await manager.query(
          `INSERT INTO fiscal_submissions (organization_id, pos_sale_id, country_code, regime, fiscal_number, document_type, status, payload, payload_sha256, sealed_at, responded_at)
           VALUES ($1, gen_random_uuid(), 'DO', 'DGII e-CF', $2, 'E31', 'ACCEPTED', $3, encode(sha256(convert_to($3, 'UTF8')), 'hex'), now(), now())`,
          [organizationId, eNCF, payload],
        );
      });
    };
    const verdicts = async () => (await rows()).filter((row) => row.kind === ReceivedFiscalDocumentKind.COMMERCIAL_APPROVAL);

    it('takes the verdict on an e-CF issued at a till, and tells who has to annul it (QA-16)', () =>
      db.asTenant(organizationId, async () => {
        await soldAtTill('E310000000077');

        await service.receiveCommercialApproval(RECEPTOR, approval(RECEPTOR));
        // Sent twice, it is kept once and announced once.
        await service.receiveCommercialApproval(RECEPTOR, approval(RECEPTOR));

        expect(await verdicts()).toEqual([
          expect.objectContaining({ documentNumber: 'E310000000077', status: 'REJECTED', rejectionReason: 'Mercancía no recibida', signerVerified: true }),
        ]);
        expect(announced.mock.calls).toEqual([
          [
            'einvoicing.customer-refused-document',
            {
              organizationId,
              documentNumber: 'E310000000077',
              customerTaxId: SUPPLIER,
              customerName: 'Colmado Pérez & Hijos',
              reason: 'Mercancía no recibida',
              invoiceId: null,
            },
          ],
        ]);
      }));

    it.each([
      ['issued to another buyer', { buyer: '130456781' }],
      ['of another total', { total: '2360.00' }],
    ])('refuses a verdict on an e-CF %s: anybody with a certificate could answer for the buyer', async (_case, filed) => {
      await soldAtTill('E310000000077', filed);
      await expect(service.receiveCommercialApproval(RECEPTOR, approval(RECEPTOR))).rejects.toMatchObject({
        messageKey: 'einvoicing.do.commercial_approval_does_not_match',
      });
      expect(await verdicts()).toEqual([]);
      expect(announced).not.toHaveBeenCalled();
    });

    it('refuses a verdict whose signature does not hold', () =>
      db.asTenant(organizationId, async () => {
        const forged = approval(RECEPTOR).replace('<Estado>2</Estado>', '<Estado>1</Estado>');
        await expect(service.receiveCommercialApproval(RECEPTOR, forged)).rejects.toMatchObject({
          messageKey: 'einvoicing.do.received_document_signature_invalid',
        });
      }));
  });

  describe('Autenticación (optional service)', () => {
    const declare = (on: boolean) =>
      db.admin.query(
        `INSERT INTO "fiscal_regime_settings" ("organization_id", "country_code", "inbound_authentication") VALUES ($1, 'DO', $2)
           ON CONFLICT ("organization_id", "country_code") DO UPDATE SET "inbound_authentication" = EXCLUDED."inbound_authentication"`,
        [organizationId, on],
      );
    const signedSeed = async (rnc = RECEPTOR) => signer.sign(await service.authenticationSeed(rnc), supplierKey, 'SemillaModel');

    it('hands out a SemillaModel with a valor and a fecha', () =>
      db.asTenant(organizationId, async () => {
        const seed = await service.authenticationSeed(RECEPTOR);
        expect(seed).toMatch(/^<\?xml[^>]*\?><SemillaModel [^>]*><valor>[A-Za-z0-9+/=]{96}<\/valor><fecha>[^<]+<\/fecha><\/SemillaModel>$/);
        expect(await service.authenticationSeed(RECEPTOR)).not.toBe(seed);
      }));

    it('exchanges a signed seed for a one-hour token, once', () =>
      db.asTenant(organizationId, async () => {
        const seed = await signedSeed();
        const token = await service.authenticate(RECEPTOR, seed);
        expect(token.token.split('.')).toHaveLength(3);
        expect(token.expedido).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
        expect(Date.parse(token.expira) - Date.parse(token.expedido)).toBe(3_600_000);
        await expect(service.authenticate(RECEPTOR, seed)).rejects.toMatchObject({ messageKey: 'einvoicing.do.receptor_auth_seed_used' });
      }));

    it('refuses a seed altered after signing and one issued for another receptor', () =>
      db.asTenant(organizationId, async () => {
        const seed = await signedSeed();
        const forged = seed.replace(/<valor>(.)/, (_m, c: string) => `<valor>${c === 'A' ? 'B' : 'A'}`);
        await expect(service.authenticate(RECEPTOR, forged)).rejects.toMatchObject({ messageKey: 'einvoicing.do.receptor_auth_seed_unknown' });

        const foreign = signer.sign(authentication.seed('130456781'), supplierKey, 'SemillaModel');
        await expect(service.authenticate(RECEPTOR, foreign)).rejects.toMatchObject({ messageKey: 'einvoicing.do.receptor_auth_seed_unknown' });
      }));

    it('refuses an unsigned seed', () =>
      db.asTenant(organizationId, async () => {
        await expect(service.authenticate(RECEPTOR, await service.authenticationSeed(RECEPTOR))).rejects.toMatchObject({
          messageKey: 'einvoicing.do.receptor_auth_signature_invalid',
        });
      }));

    it('asks nothing of a company that did not declare authentication', () =>
      db.asTenant(organizationId, async () => {
        await declare(false);
        const ack = await service.receiveEcf(RECEPTOR, supplierEcf());
        expect(tag(ack, 'Estado')).toBe('0');
      }));

    it('requires a valid token for this receptor once declared', () =>
      db.asTenant(organizationId, async () => {
        await declare(true);
        await expect(service.receiveEcf(RECEPTOR, supplierEcf())).rejects.toMatchObject({
          messageKey: 'einvoicing.do.receptor_token_required',
        });
        await expect(service.receiveEcf(RECEPTOR, supplierEcf(), 'Bearer a.b.c')).rejects.toMatchObject({
          messageKey: 'einvoicing.do.receptor_token_invalid',
        });

        // A token another receptor handed out opens nothing here.
        const elsewhere = await authentication.exchange('130456781', signer.sign(authentication.seed('130456781'), supplierKey, 'SemillaModel'));
        await expect(service.receiveEcf(RECEPTOR, supplierEcf(), `Bearer ${elsewhere.token}`)).rejects.toMatchObject({
          messageKey: 'einvoicing.do.receptor_token_invalid',
        });

        const { token } = await service.authenticate(RECEPTOR, await signedSeed());
        const ack = await service.receiveEcf(RECEPTOR, supplierEcf(), `Bearer ${token}`);
        expect(tag(ack, 'Estado')).toBe('0');
        await expect(service.receiveCommercialApproval(RECEPTOR, 'x', undefined)).rejects.toMatchObject({
          messageKey: 'einvoicing.do.receptor_token_required',
        });
      }));

    it('tells the settings screen the addresses to register', () =>
      db.asTenant(organizationId, async () => {
        await declare(true);
        const services = await service.services(organizationId);
        expect(services).toEqual({
          ready: true,
          inboundAuthentication: true,
          baseUrl: `https://erp.example.do/api/v1/einvoicing/do/receptor/${RECEPTOR}`,
          authenticationUrl: `https://erp.example.do/api/v1/einvoicing/do/receptor/${RECEPTOR}/fe/autenticacion`,
          receptionUrl: `https://erp.example.do/api/v1/einvoicing/do/receptor/${RECEPTOR}/fe/recepcion/api/ecf`,
          commercialApprovalUrl: `https://erp.example.do/api/v1/einvoicing/do/receptor/${RECEPTOR}/fe/aprobacioncomercial/api/ecf`,
        });
      }));
  });
});
