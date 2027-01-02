import { UploadInspector } from '../common/uploads/upload-inspector';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import type { BillCaptureService } from './bill-capture.service';
import { ReceivedBillsService } from './received-bills.service';
import {
  ReceivedAuthorityStatus,
  ReceivedDocumentVerifierRegistry,
  type ReceivedVerification,
} from '../contracts/fiscal-records/received-document-verification.contract';

import { ReceivedDocumentAnswerRegistry } from '../contracts/fiscal-records/received-document-answer.contract';

/**
 * From the receptor's table to a purchase, against the migrated schema: which received documents are
 * purchases to enter, which are entered already, and what a suggested bill is read from.
 */
describeWithDb('received e-CF → supplier bill, against the real schema', () => {
  let db: AppRoleHarness;
  let organizationId: string;
  let service: ReceivedBillsService;
  const ids: Record<string, string> = {};
  // Electronic invoicing's verifier, as Purchasing reaches it: through the contract (H-04). What the
  // verifier itself asks and keeps is proven in einvoicing's received-document-verification spec.
  const accepted: ReceivedVerification = { checked: true, status: ReceivedAuthorityStatus.ACCEPTED, checkedAt: new Date() };
  const verify = jest.fn(async (_org: string, _id: string): Promise<ReceivedVerification> => accepted);
  const verifier = new ReceivedDocumentVerifierRegistry();
  verifier.register({ verify });
  // The answers are electronic invoicing's too; how one is given is proven in received-document-answers.
  const answers = new ReceivedDocumentAnswerRegistry();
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
    reviewReading: jest.fn(
      async (_org: string, _attachment: unknown, reading: unknown) => ({ reading }),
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
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'received-bills');
    const org = organizationId;
    const one = async (sql: string, params: unknown[]) =>
      (await db.admin.query(sql, params))[0].id as string;
    const supplier = await one(
      `INSERT INTO suppliers (organization_id, name, "taxId", country, identity_document_type_code, identity_document_country)
       VALUES ($1, 'Suplidor SRL', '130-86234-6', 'DO', 'RNC', 'DO') RETURNING id`,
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
                                                document_type, issue_date, total, status, payload, issuer_name)
         VALUES ($1, 'DO', $2, $3, '131246753', $4, $7, '2026-09-05', 1180, $5, $6, $8) RETURNING id`,
        [org, kind, issuer, number, status, payload, number.slice(1, 3), issuer === '101234563' ? 'Colmado La Fe' : 'Suplidor SRL'],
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
    await db.admin.query(
      `INSERT INTO vendor_bills (organization_id, vendor_id, supplier_fiscal_number, date, "dueDate", total, total_in_base_currency,
                                 version, status, services_amount, goods_amount, tax_amount, fiscal_attributes, currency_code, supplier_name, supplier_tax_id, supplier_tax_id_type, supplier_tax_id_country, supplier_country)
       VALUES ($1, $2, 'E31-0000000123', '2026-09-05', '2026-09-05', 1180, 1180, 1, 'OPEN', 0, 1000, 180, '{}'::jsonb, 'DOP', (SELECT name FROM suppliers WHERE id = $2), (SELECT "taxId" FROM suppliers WHERE id = $2), (SELECT identity_document_type_code FROM suppliers WHERE id = $2), (SELECT identity_document_country FROM suppliers WHERE id = $2), (SELECT country FROM suppliers WHERE id = $2))`,
      [org, supplier],
    );
    ids.supplier = supplier;
    service = new ReceivedBillsService(
      db.uow,
      capture as unknown as BillCaptureService,
      new UploadInspector(),
      verifier,
      answers,
    );
    service.onModuleInit();
  });

  afterAll(() => dropTestOrganization(db.admin, organizationId));

  it('lists the suppliers’ documents received, with their supplier and the bill entered from each', () =>
    db.asTenant(organizationId, async () => {
      const { items: list } = await service.list(organizationId);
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
    }));

  // It gave the newest 500 and nothing said there were more: with a year of e-CF received, the
  // purchases to enter that were older were not on the page nor anywhere else.
  it('gives them a page at a time, and leaves out what is not to enter before counting the page', () =>
    db.asTenant(organizationId, async () => {
      const walk = async (query: { pending?: boolean; limit: number }) => {
        const pages: string[][] = [];
        for (let cursor: string | null | undefined; cursor !== null; ) {
          const page = await service.list(organizationId, { ...query, cursor });
          pages.push(page.items.map((row) => row.documentNumber));
          cursor = page.nextCursor;
        }
        return pages;
      };
      // Newest first, all received in one millisecond of the test or in several: none twice, none lost.
      const [everything] = await walk({ limit: 200 });
      expect(everything).toHaveLength(4);
      expect(await walk({ limit: 1 })).toEqual(everything.map((number) => [number]));
      expect((await walk({ limit: 3 })).map((page) => page.length)).toEqual([3, 1]);

      const refused = jest.spyOn(answers, 'answersOf').mockImplementation(
        async (_org, received) => new Map(received.filter((id) => id === ids.unknownSupplier).map((id) => [id, { verdict: 'REJECTED' } as never])),
      );
      const toEnter = everything.filter((number) => !['E310000000123', 'E310000000001'].includes(number));
      expect(await walk({ pending: true, limit: 200 })).toEqual([toEnter]);
      // Full pages, though some of what was read for them was left out.
      expect(await walk({ pending: true, limit: 1 })).toEqual(toEnter.map((number) => [number]));
      refused.mockRestore();
      await expect(service.list(organizationId, { cursor: 'bogus' })).rejects.toMatchObject({ messageKey: 'common.invalid_cursor' });
    }));

  it('names an issuer the company has not recorded as its document does (QA-16)', () =>
    db.asTenant(organizationId, async () => {
      const row = (await service.list(organizationId)).items.find((one) => one.id === ids.unknownSupplier);
      expect(row).toMatchObject({ supplier: null, issuerName: 'Colmado La Fe', issuerTaxId: '101234563' });
    }));

  it('knows the live purchase recorded from a document, whatever way its number was written', () =>
    db.asTenant(organizationId, async () => {
      const purchase = (documentNumber: string, issuerTaxId = '130-86234-6') =>
        answers.purchaseOf(db.admin.manager, organizationId, { issuerTaxId, documentNumber });
      expect(await purchase('E310000000123')).toEqual({ id: expect.any(String) });
      expect(await purchase('E310000000124')).toBeNull();
      expect(await purchase('E310000000123', '101234563')).toBeNull();
    }));

  it('reads a received e-CF into a suggested bill, staging its XML as the evidence', () =>
    db.asTenant(organizationId, async () => {
      await service.suggest(organizationId, null, ids.pending);
      expect(capture.stage).toHaveBeenCalledWith(
        organizationId,
        null,
        expect.objectContaining({ fileName: 'E310000000124.xml', kind: 'xml' }),
      );
      const read = capture.reviewReading.mock.calls.at(-1)?.[2] as Record<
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
        lines: [{ description: 'Resma de papel', nature: 'GOODS', taxRate: 0.18 }],
      });
    }));

  it('refuses what is not a purchase to enter', () =>
    db.asTenant(organizationId, async () => {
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
    }));

  describe('the authority’s word before a purchase (audit 2026-12-12, H-04)', () => {
    beforeEach(() => verify.mockClear());

    it('asks about the document before proposing a bill from it', () =>
      db.asTenant(organizationId, async () => {
        await service.suggest(organizationId, null, ids.pending);
        expect(verify).toHaveBeenCalledWith(organizationId, ids.pending);
      }));

    it('refuses a document the authority rejected or does not hold', () =>
      db.asTenant(organizationId, async () => {
        verify.mockResolvedValueOnce({ checked: true, status: ReceivedAuthorityStatus.REJECTED, checkedAt: new Date() });
        await expect(service.suggest(organizationId, null, ids.pending)).rejects.toMatchObject({
          messageKey: 'accounts_payable.received_document_rejected_by_authority',
        });
        verify.mockResolvedValueOnce({ checked: true, status: ReceivedAuthorityStatus.NOT_FOUND, checkedAt: new Date() });
        await expect(service.suggest(organizationId, null, ids.pending)).rejects.toMatchObject({
          messageKey: 'accounts_payable.received_document_not_found_at_authority',
        });
      }));

    it('proceeds without the answer only when no question could be asked, and never past a failure', () =>
      db.asTenant(organizationId, async () => {
        verify.mockResolvedValueOnce({ checked: false, reason: 'external_effects_disabled' });
        await expect(service.suggest(organizationId, null, ids.pending)).resolves.toBeDefined();
        verify.mockRejectedValueOnce(new Error('ECONNRESET'));
        await expect(service.suggest(organizationId, null, ids.pending)).rejects.toThrow('ECONNRESET');
      }));

    it('shows what the authority last said in the list', () =>
      db.asTenant(organizationId, async () => {
        await db.admin.query(
          `UPDATE "received_fiscal_documents" SET "authority_status" = 'CONDITIONAL', "authority_checked_at" = now() WHERE "id" = $1`,
          [ids.pending],
        );
        const row = (await service.list(organizationId)).items.find((r) => r.documentNumber === 'E310000000124');
        expect(row).toMatchObject({ authorityStatus: 'CONDITIONAL', authorityCheckedAt: expect.any(Date) });
      }));
  });

  afterAll(() => db?.close());
});
