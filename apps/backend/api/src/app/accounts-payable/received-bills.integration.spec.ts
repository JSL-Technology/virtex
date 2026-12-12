import { DataSource } from 'typeorm';
import { UploadInspector } from '../common/uploads/upload-inspector';
import {
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openTestDataSource,
} from '../common/database/testing/integration-db';
import type { BillCaptureService } from './bill-capture.service';
import { ReceivedBillsService } from './received-bills.service';
import { ReceivedFiscalDocument } from '../einvoicing/entities/received-fiscal-document.entity';
import { ReceivedDocumentVerificationService } from '../einvoicing/services/received-document-verification.service';
import type { ReceivedDocumentVerdict } from '../einvoicing/regimes/fiscal-regime.types';
import { ExternalEffectDisabledError } from '../config/external-effects';

/**
 * From the receptor's table to a purchase, against the migrated schema: which received documents are
 * purchases to enter, which are entered already, and what a suggested bill is read from.
 */
describeWithDb('received e-CF → supplier bill, against the real schema', () => {
  let ds: DataSource;
  let organizationId: string;
  let service: ReceivedBillsService;
  const ids: Record<string, string> = {};
  // The DGII's «Consulta de estado e-CF», as the adapter answers it (H-04).
  const verifyReceived = jest.fn(
    async (_org: string, _manager: unknown, query: { documentNumber: string }): Promise<ReceivedDocumentVerdict> => ({
      status: 'ACCEPTED',
      total: query.documentNumber === 'E310000000124' ? 1180 : null,
      raw: { codigo: 1, estado: 'Aceptado' },
    }),
  );
  const capture = {
    stage: jest.fn(
      async (
        _org: string,
        _user: string | null,
        document: { fileName: string; mimeType: string },
      ) => ({
        id: 'staged-1',
        fileName: document.fileName,
        mimeType: document.mimeType,
        sha256: 'x',
      }),
    ),
    review: jest.fn(
      async (_org: string, _attachment: unknown, read: unknown) => ({ read }),
    ),
  };

  /**
   * The parts of an e-CF the reader uses, in the schema's order. The reader itself is held to the
   * builder's XSD-valid documents in `received-ecf-reading.spec.ts`; here only the path matters.
   */
  const ecf = ({
    type = '31',
    number = 'E310000000123',
  }: { type?: string; number?: string } = {}) =>
    `<ECF><Encabezado><Version>1.0</Version><IdDoc><TipoeCF>${type}</TipoeCF><eNCF>${number}</eNCF>` +
    `<IndicadorMontoGravado>0</IndicadorMontoGravado><TipoIngresos>01</TipoIngresos><TipoPago>1</TipoPago>` +
    `<TablaFormasPago><FormaDePago><FormaPago>1</FormaPago><MontoPago>1180.00</MontoPago></FormaDePago></TablaFormasPago></IdDoc>` +
    `<Emisor><RNCEmisor>130862346</RNCEmisor><RazonSocialEmisor>Suplidor SRL</RazonSocialEmisor><FechaEmision>05-09-2026</FechaEmision></Emisor>` +
    `<Comprador><RNCComprador>131246753</RNCComprador></Comprador>` +
    `<Totales><MontoGravadoTotal>1000.00</MontoGravadoTotal><MontoGravadoI1>1000.00</MontoGravadoI1><ITBIS1>18</ITBIS1>` +
    `<TotalITBIS>180.00</TotalITBIS><TotalITBIS1>180.00</TotalITBIS1><MontoTotal>1180.00</MontoTotal></Totales></Encabezado>` +
    `<DetallesItems><Item><NumeroLinea>1</NumeroLinea><IndicadorFacturacion>1</IndicadorFacturacion><NombreItem>Resma de papel</NombreItem>` +
    `<IndicadorBienoServicio>1</IndicadorBienoServicio><CantidadItem>2</CantidadItem><PrecioUnitarioItem>500.00</PrecioUnitarioItem>` +
    `<MontoItem>1000.00</MontoItem></Item></DetallesItems></ECF>`;

  beforeAll(async () => {
    ds = await openTestDataSource();
    organizationId = await createTestOrganization(ds, 'received-bills');
    const org = organizationId;
    const one = async (sql: string, params: unknown[]) =>
      (await ds.query(sql, params))[0].id as string;
    const supplier = await one(
      `INSERT INTO suppliers (organization_id, name, "taxId", country) VALUES ($1, 'Suplidor SRL', '130-86234-6', 'DO') RETURNING id`,
      [org],
    );
    const received = (
      kind: string,
      status: string,
      issuer: string,
      number: string,
      payload: string,
    ) =>
      one(
        `INSERT INTO received_fiscal_documents (organization_id, country_code, kind, issuer_tax_id, buyer_tax_id, document_number,
                                                document_type, issue_date, total, status, payload)
         VALUES ($1, 'DO', $2, $3, '131246753', $4, $7, '2026-09-05', 1180, $5, $6) RETURNING id`,
        [org, kind, issuer, number, status, payload, number.slice(1, 3)],
      );
    ids.entered = await received(
      'FISCAL_DOCUMENT',
      'RECEIVED',
      '130862346',
      'E310000000123',
      ecf(),
    );
    ids.pending = await received(
      'FISCAL_DOCUMENT',
      'RECEIVED',
      '130862346',
      'E310000000124',
      ecf({ number: 'E310000000124' }),
    );
    ids.unknownSupplier = await received(
      'FISCAL_DOCUMENT',
      'RECEIVED',
      '101234563',
      'E310000000001',
      ecf({ number: 'E310000000001' }),
    );
    ids.refused = await received(
      'FISCAL_DOCUMENT',
      'NOT_RECEIVED',
      '130862346',
      'E310000000125',
      ecf({ number: 'E310000000125' }),
    );
    ids.approval = await received(
      'COMMERCIAL_APPROVAL',
      'ACCEPTED',
      '131246753',
      'E310000000009',
      '<ACECF/>',
    );
    ids.purchase = await received(
      'FISCAL_DOCUMENT',
      'RECEIVED',
      '131246753',
      'E410000000001',
      ecf({ type: '41', number: 'E410000000001' }),
    );
    // The first is entered already: a live bill of that supplier with that number (written with a dash).
    await ds.query(
      `INSERT INTO vendor_bills (organization_id, vendor_id, supplier_fiscal_number, date, "dueDate", total, total_in_base_currency,
                                 version, status, services_amount, goods_amount, tax_amount, fiscal_attributes)
       VALUES ($1, $2, 'E31-0000000123', '2026-09-05', '2026-09-05', 1180, 1180, 1, 'OPEN', 0, 1000, 180, '{}'::jsonb)`,
      [org, supplier],
    );
    ids.supplier = supplier;
    service = new ReceivedBillsService(
      ds,
      capture as unknown as BillCaptureService,
      new UploadInspector(),
      new ReceivedDocumentVerificationService(ds.getRepository(ReceivedFiscalDocument), {
        forCountry: () => ({ verifyReceived }),
      } as never),
    );
  });

  afterAll(() => dropTestOrganization(ds, organizationId));

  it('lists the suppliers’ documents received, with their supplier and the bill entered from each', async () => {
    const list = await service.list(organizationId);
    const byNumber = Object.fromEntries(
      list.map((row) => [row.documentNumber, row]),
    );
    // Not the one turned away, not the customer's approval.
    expect(Object.keys(byNumber).sort()).toEqual([
      'E310000000001',
      'E310000000123',
      'E310000000124',
      'E410000000001',
    ]);
    expect(byNumber['E310000000123']).toMatchObject({
      supplier: { id: ids.supplier, name: 'Suplidor SRL' },
      billId: expect.any(String),
      total: '1180.00',
      issueDate: '2026-09-05',
    });
    expect(byNumber['E310000000124']).toMatchObject({
      supplier: { id: ids.supplier },
      billId: null,
    });
    expect(byNumber['E310000000001']).toMatchObject({
      supplier: null,
      billId: null,
    });
  });

  it('reads a received e-CF into a suggested bill, staging its XML as the evidence', async () => {
    await service.suggest(organizationId, null, ids.pending);
    expect(capture.stage).toHaveBeenCalledWith(
      organizationId,
      null,
      expect.objectContaining({ fileName: 'E310000000124.xml', kind: 'xml' }),
    );
    const read = capture.review.mock.calls.at(-1)?.[2] as Record<
      string,
      unknown
    >;
    expect(read).toMatchObject({
      documentKind: 'invoice',
      supplierTaxId: '130862346',
      supplierFiscalNumber: 'E310000000124',
      issueDate: '2026-09-05',
      paymentMethodCode: '01',
      subtotal: 1000,
      taxAmount: 180,
      total: 1180,
      confidence: { supplier: 1, document: 1, dates: 1, amounts: 1, lines: 1 },
    });
    // The 606's own classification is the company's to choose: asked, not read.
    expect(read['fiscalAttributes']).toMatchObject({
      purchaseCategory: null,
      isrRetentionType: null,
    });
  });

  it('refuses what is not a purchase to enter', async () => {
    await expect(
      service.suggest(organizationId, null, ids.refused),
    ).rejects.toMatchObject({
      messageKey: 'accounts_payable.received_document_not_a_purchase',
    });
    await expect(
      service.suggest(organizationId, null, ids.approval),
    ).rejects.toMatchObject({
      messageKey: 'accounts_payable.received_document_not_a_purchase',
    });
    await expect(
      service.suggest(organizationId, null, ids.purchase),
    ).rejects.toMatchObject({
      messageKey: 'accounts_payable.received_document_unreadable',
      params: { document: 'E410000000001' },
    });
    await expect(
      service.suggest(
        organizationId,
        null,
        '00000000-0000-4000-8000-000000000000',
      ),
    ).rejects.toMatchObject({
      messageKey: 'accounts_payable.received_document_not_found',
    });
  });

  describe('the authority’s word before a purchase (audit 2026-12-12, H-04)', () => {
    const resetAnswer = () =>
      ds.query(`UPDATE "received_fiscal_documents" SET "authority_status" = NULL, "authority_checked_at" = NULL WHERE "id" = $1`, [ids.pending]);
    beforeEach(async () => {
      verifyReceived.mockClear();
      await resetAnswer();
    });
    afterEach(() => verifyReceived.mockClear());

    it('keeps the DGII’s acceptance on the document and asks only once', async () => {
      await service.suggest(organizationId, null, ids.pending);
      await service.suggest(organizationId, null, ids.pending);
      expect(verifyReceived).toHaveBeenCalledTimes(1);
      expect(verifyReceived.mock.calls[0][2]).toMatchObject({ issuerTaxId: '130862346', documentNumber: 'E310000000124' });
      const row = (await service.list(organizationId)).find((r) => r.documentNumber === 'E310000000124');
      expect(row).toMatchObject({ authorityStatus: 'ACCEPTED', authorityCheckedAt: expect.any(Date) });
    });

    it('refuses a document the DGII rejected or does not hold, and asks again while it does not', async () => {
      verifyReceived.mockResolvedValueOnce({ status: 'REJECTED', total: null, raw: { codigo: 2 } });
      await expect(service.suggest(organizationId, null, ids.pending)).rejects.toMatchObject({
        messageKey: 'accounts_payable.received_document_rejected_by_authority',
      });
      await resetAnswer();
      verifyReceived.mockResolvedValueOnce({ status: 'NOT_FOUND', total: null, raw: { codigo: 0 } });
      await expect(service.suggest(organizationId, null, ids.pending)).rejects.toMatchObject({
        messageKey: 'accounts_payable.received_document_not_found_at_authority',
      });
      // «No encontrado» is asked again: the supplier may still be transmitting.
      await service.suggest(organizationId, null, ids.pending);
      expect(verifyReceived).toHaveBeenCalledTimes(3);
    });

    it('treats an acceptance of another total as not this document', async () => {
      verifyReceived.mockResolvedValueOnce({ status: 'ACCEPTED', total: 118, raw: { codigo: 1, montoTotal: 118 } });
      await expect(service.suggest(organizationId, null, ids.pending)).rejects.toMatchObject({
        messageKey: 'accounts_payable.received_document_rejected_by_authority',
      });
    });

    it('proceeds without the question only where the process may not call out', async () => {
      verifyReceived.mockRejectedValueOnce(new ExternalEffectDisabledError('fiscal' as never));
      await expect(service.suggest(organizationId, null, ids.pending)).resolves.toBeDefined();
      verifyReceived.mockRejectedValueOnce(new Error('ECONNRESET'));
      await expect(service.suggest(organizationId, null, ids.pending)).rejects.toThrow('ECONNRESET');
    });
  });
});
