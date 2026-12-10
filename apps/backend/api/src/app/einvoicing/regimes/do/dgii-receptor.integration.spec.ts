import { readFileSync } from 'fs';
import { join } from 'path';
import { DataSource } from 'typeorm';
import { createTestOrganization, describeWithDb, openTestDataSource } from '../../../common/database/testing/integration-db';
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

/**
 * The company as an electronic receptor (audit 2026-12-10, C-04), against a real PostgreSQL, the
 * DGII's own XSD and real signatures made with the PKCS#12 fixtures a developer uploads.
 *
 * A supplier (RNC 131190317) sends the tenant (RNC 101010632) an e-CF; the tenant must answer
 * with a signed ARECF whose Estado and motive say what happened, and keep what it received.
 */
describeWithDb('the DGII receptor: Recepción and Aprobación comercial', () => {
  jest.setTimeout(120_000);

  const FIXTURES = join(__dirname, '../../../../../../../../tools/fixtures/signing-certificates');
  const PASSWORD = 'virtex-pruebas';
  const RECEPTOR = '101010632';
  const SUPPLIER = '131190317';

  const vault = new CertificateVaultService({
    get: (key: string) => (key === 'SIGNING_CERT_ENCRYPTION_KEY' ? 'clave-de-prueba-para-certificados' : undefined),
  } as never);
  const signer = new EcfSignerService();
  const schema = new DgiiSchemaValidatorService();
  const builder = new EcfXmlBuilderService();
  const pfx = (rnc: string) => readFileSync(join(FIXTURES, `test-ecf-do-${rnc}.p12`));
  const supplierKey: LoadedCertificate = vault.parsePkcs12(pfx(SUPPLIER), PASSWORD);

  let dataSource: DataSource;
  let service: DgiiReceptorService;
  let organizationId: string;
  let sequence = 0;

  beforeAll(async () => {
    dataSource = await openTestDataSource();
    service = new DgiiReceptorService(
      dataSource.getRepository(ReceivedFiscalDocument),
      dataSource.getRepository(SigningCertificate),
      dataSource.getRepository('Invoice') as never,
      vault,
      signer,
      new DgiiEventXmlBuilder(),
      schema,
      dataSource,
    );
  });

  afterAll(async () => {
    await dataSource?.destroy();
  });

  beforeEach(async () => {
    organizationId = await createTestOrganization(dataSource, 'QA-RECEPTOR');
    await dataSource.query(`UPDATE "organizations" SET "country" = 'DO', "tax_id" = $2, "timezone" = 'America/Santo_Domingo' WHERE "id" = $1`, [
      organizationId,
      RECEPTOR,
    ]);
    await dataSource.getRepository(SigningCertificate).save({
      organizationId,
      regime: 'DGII',
      alias: 'Receptor de prueba',
      encryptedPfx: vault.encrypt(pfx(RECEPTOR)),
      encryptedPassword: vault.encrypt(PASSWORD),
      isActive: true,
      notAfter: new Date(Date.now() + 86_400_000),
    } as Partial<SigningCertificate>);
  });

  afterEach(async () => {
    await dataSource.query(`DELETE FROM "organizations" WHERE "id" = $1`, [organizationId]);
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
  const rows = () => dataSource.getRepository(ReceivedFiscalDocument).find({ where: { organizationId }, order: { receivedAt: 'ASC' } });

  it('acknowledges a valid e-CF with Estado 0, signed and conforming to ARECF v1.0.xsd, and keeps it', async () => {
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
  });

  it('answers a second copy «envío duplicado» (motive 3) and keeps the first as received', async () => {
    const ecf = supplierEcf();
    await service.receiveEcf(RECEPTOR, ecf);
    const again = await service.receiveEcf(RECEPTOR, ecf);

    expect([tag(again, 'Estado'), tag(again, 'CodigoMotivoNoRecibido')]).toEqual(['1', '3']);
    expect((await rows()).map((r) => [r.status, r.reasonCode])).toEqual([
      [ReceivedFiscalDocumentStatus.RECEIVED, null],
      [ReceivedFiscalDocumentStatus.NOT_RECEIVED, 3],
    ]);
  });

  it('refuses a document altered after it was signed (motive 2)', async () => {
    const forged = supplierEcf().replace('<MontoTotal>1180.00</MontoTotal>', '<MontoTotal>118.00</MontoTotal>');
    const ack = await service.receiveEcf(RECEPTOR, forged);
    expect([tag(ack, 'Estado'), tag(ack, 'CodigoMotivoNoRecibido')]).toEqual(['1', '2']);
  });

  it('refuses an e-CF addressed to another buyer (motive 4)', async () => {
    const ack = await service.receiveEcf(RECEPTOR, supplierEcf('130456781'));
    expect([tag(ack, 'Estado'), tag(ack, 'CodigoMotivoNoRecibido')]).toEqual(['1', '4']);
  });

  it('refuses an e-CF its own schema rejects, even well signed (motive 1)', async () => {
    const unsigned = builder
      .build({
        tipoECF: '31', eNCF: 'E310000099999', fechaVencimientoSecuencia: '31-12-2027', tipoIngresos: '01', tipoPago: '1',
        fechaEmision: '09-11-2026', emisor: { rnc: SUPPLIER, razonSocial: 'P', direccion: 'D' }, comprador: { rnc: RECEPTOR, razonSocial: 'R' },
        items: [{ nombre: 'X', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 1, itbisTasa: 0.18 }],
      })
      .replace('<TipoIngresos>01</TipoIngresos>', '<TipoIngresos>99</TipoIngresos>');
    const ack = await service.receiveEcf(RECEPTOR, signer.sign(unsigned, supplierKey, 'ECF'));
    expect([tag(ack, 'Estado'), tag(ack, 'CodigoMotivoNoRecibido')]).toEqual(['1', '1']);
  });

  it('is not found for an RNC with no active receptor', async () => {
    await expect(service.receiveEcf('130000001', supplierEcf())).rejects.toMatchObject({ messageKey: 'einvoicing.do.receptor_not_found' });
  });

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

    it('refuses a verdict on another issuer’s document', async () => {
      await expect(service.receiveCommercialApproval(RECEPTOR, approval('130456781'))).rejects.toMatchObject({
        messageKey: 'einvoicing.do.commercial_approval_not_for_this_issuer',
      });
    });

    it('refuses a verdict on a document this company never issued', async () => {
      await expect(service.receiveCommercialApproval(RECEPTOR, approval(RECEPTOR))).rejects.toMatchObject({
        messageKey: 'einvoicing.do.commercial_approval_unknown_document',
      });
    });

    it('refuses a verdict whose signature does not hold', async () => {
      const forged = approval(RECEPTOR).replace('<Estado>2</Estado>', '<Estado>1</Estado>');
      await expect(service.receiveCommercialApproval(RECEPTOR, forged)).rejects.toMatchObject({
        messageKey: 'einvoicing.do.received_document_signature_invalid',
      });
    });
  });
});
