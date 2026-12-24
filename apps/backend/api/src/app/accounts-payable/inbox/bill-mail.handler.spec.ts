import sharp from 'sharp';
import { BillMailHandler, draftFrom, reviewReasons } from './bill-mail.handler';
import { BillCaptureSuggestion, SupplierDocument } from '../bill-capture.service';
import { InboundMailAttachment, InboundMailHandlerRegistry, InboundMailMessage } from '../../contracts/inbound-mail/inbound-mail.contract';
import { MALWARE_SCAN_UNAVAILABLE, UploadInspector } from '../../common/uploads/upload-inspector';
import type { MalwareScanner } from '../../common/uploads/scanning/malware-scanner';
import { brokenPng, sampleHeic, sampleJpeg, samplePdf } from '../../common/uploads/testing/sample-files';
import { ScriptedScanner, notScanning, unavailableScanner } from '../../common/uploads/testing/scanners';
import { pdfCarryingEicar } from '../../common/uploads/testing/malware-samples';
import { fakeTenantDataSource } from '../../shared/tenancy/testing';

/** The electronic document a supplier mails: what it states needs no model to be read. */
const electronicXml = Buffer.from('<?xml version="1.0"?><ECF><Encabezado><IdDoc><eNCF>E310000000101</eNCF></IdDoc></Encabezado></ECF>');

const suggestion = (overrides: Partial<BillCaptureSuggestion> = {}): BillCaptureSuggestion =>
  ({
    attachment: { id: 'att-1', fileName: 'f.pdf', mimeType: 'application/pdf' },
    documentKind: 'invoice',
    market: { countryCode: 'DO', generic: false, documentKind: 'NCF' },
    supplier: { match: { id: 'sup-1', name: 'Distribuidora', taxId: '131246753' }, name: 'Distribuidora', taxId: '131246753', taxIdValid: true, registry: null, contact: null },
    bill: {
      supplierFiscalNumber: 'B0100000123',
      modifiedSupplierFiscalNumber: null,
      date: '2026-10-05',
      dueDate: null,
      currencyCode: 'DOP',
      paymentMethodCode: null,
      // What this market's authority asks about a purchase, by the keys the market declares.
      fiscalAttributes: { purchaseCategory: '09' },
      taxAmount: 1033.2,
      serviceCharge: null,
      subtotal: 5740,
      total: 6773.2,
    },
    lines: [{ description: 'Cemento', quantity: 10, unitPrice: 574, total: 5740, productId: 'cement', expenseAccountId: null, matchedBy: 'history' }],
    checks: { supplierDocument: { status: 'ok', error: null, type: 'B01', warnings: [] }, arithmetic: [], duplicateBillId: null, sameFileBillId: null, otherBuyerTaxId: null },
    confidence: { supplier: 1, document: 1, dates: 1, amounts: 1, lines: 1 },
    ...overrides,
  }) as BillCaptureSuggestion;

/** An attachment as the mailbox kept it: these bytes, whatever its sender declared them to be. */
const attached = (id: string, fileName: string, bytes: Buffer, mimeType: string): InboundMailAttachment => ({
  id,
  fileName,
  mimeType,
  size: bytes.length,
  read: async () => bytes,
});

const message: InboundMailMessage = {
  id: 'msg-1',
  organizationId: 'org-1',
  purpose: 'BILLS',
  from: 'ana@supplier.com',
  fromName: null,
  subject: 'Factura',
  text: '',
  receivedAt: new Date(),
  attachments: [attached('a', 'f.pdf', samplePdf(), 'application/pdf')],
  mailboxOwnerUserId: null,
};

function build(
  read: BillCaptureSuggestion,
  poRows: unknown[] = [],
  {
    inPlan = true,
    available = true,
    electronic = read,
    scanner = notScanning(),
  }: { inPlan?: boolean; available?: boolean; electronic?: BillCaptureSuggestion; scanner?: MalwareScanner } = {},
) {
  const dataSource = fakeTenantDataSource();
  (dataSource as unknown as { query: unknown }).query = jest.fn(async () => poRows);
  const capture = {
    capture: jest.fn(async () => read),
    readElectronicDocument: jest.fn(async (_organizationId: string, _userId: null, document: SupplierDocument) => (document.kind === 'xml' ? electronic : null)),
    stage: jest.fn(async (_organizationId: string, _userId: null, document: SupplierDocument) => ({ id: `staged-${document.fileName}` })),
    attach: jest.fn(async () => undefined),
  };
  const bills = { create: jest.fn(async () => ({ id: 'bill-1', supplierFiscalNumber: 'B0100000123' })) };
  const handler = new BillMailHandler(
    new InboundMailHandlerRegistry(),
    capture as never,
    bills as never,
    { checkFeature: async () => inPlan } as never,
    { available: () => available } as never,
    new UploadInspector(scanner),
    dataSource,
  );
  return { handler, capture, bills };
}

/** The document `capture` was handed on its `call`-th call. */
const readDocument = (capture: { capture: jest.Mock }, call = 0) => (capture.capture.mock.calls[call] as unknown as [string, null, SupplierDocument])[2];

describe('BillMailHandler', () => {
  it('turns a bill nothing is in doubt about into a draft, linked to the order it is clearly for', async () => {
    const { handler, bills, capture } = build(suggestion(), [
      { id: 'po-1', number: 'OC-1', total: '5740', line_id: 'pol-1', product_id: 'cement', quantity: '10', billed_quantity: '0', unit_price: '574' },
    ]);
    const outcome = await handler.handle(message);
    expect(capture.capture).toHaveBeenCalledWith('org-1', null, expect.objectContaining({ fileName: 'f.pdf' }), { kind: 'mail', inboundMessageId: 'msg-1' });
    expect(outcome).toEqual({ status: 'PROCESSED', records: [{ type: 'vendor_bill', id: 'bill-1', label: 'B0100000123', link: '/accounts-payable/bill-1' }] });
    const [dto, , actor] = bills.create.mock.calls[0] as unknown as [Record<string, unknown>, string, unknown];
    expect(dto).toMatchObject({ vendorId: 'sup-1', purchaseOrderId: 'po-1', dueDate: '2026-10-05', attachmentIds: ['att-1'] });
    expect((dto['lines'] as Array<Record<string, unknown>>)[0]).toMatchObject({ productId: 'cement', purchaseOrderLineId: 'pol-1' });
    expect(actor).toBeNull();
  });

  it('leaves anything in doubt for a person, with what was read', async () => {
    const { handler, bills } = build(suggestion({ supplier: { match: null, name: 'Nuevo', taxId: '131246753', taxIdValid: true, registry: null, contact: null } }));
    const outcome = await handler.handle(message);
    expect(bills.create).not.toHaveBeenCalled();
    expect(outcome.status).toBe('NEEDS_REVIEW');
    expect((outcome.review as { bills: Array<{ reasons: string[] }> }).bills[0].reasons).toEqual(['unknown_supplier']);
  });

  it('leaves for a person a document that names another company as its buyer', async () => {
    const read = suggestion();
    const { handler, bills } = build({ ...read, checks: { ...read.checks, otherBuyerTaxId: '130862346' } });
    const outcome = await handler.handle(message);
    expect(bills.create).not.toHaveBeenCalled();
    expect((outcome.review as { bills: Array<{ reasons: string[] }> }).bills[0].reasons).toEqual(['other_buyer']);
  });

  it('rejects a message with no document to read', async () => {
    const { handler } = build(suggestion());
    expect(await handler.handle({ ...message, attachments: [] })).toMatchObject({ status: 'REJECTED', reason: 'inbound_mail.no_document' });
  });

  it('judges each attachment by its bytes as a supplier document, and names the ones it could not read', async () => {
    const { handler, capture } = build(suggestion());
    const outcome = await handler.handle({
      ...message,
      attachments: [
        // A phone's photo in a format the image library cannot decode, and a picture that is not one.
        attached('h', 'IMG_0001.heic', sampleHeic(), 'image/heic'),
        attached('b', 'recibo.png', brokenPng(), 'image/png'),
        // A PDF its mail program declared as anything at all: read as the PDF it is.
        attached('a', 'factura', samplePdf(), 'application/octet-stream'),
      ],
    });

    expect(capture.capture).toHaveBeenCalledTimes(1);
    expect(readDocument(capture)).toMatchObject({ purpose: 'vendorBill', kind: 'pdf', mimeType: 'application/pdf', fileName: 'factura.pdf' });
    // The bill read is a draft; the two it could not read keep the message in front of a person.
    expect(outcome).toEqual({
      status: 'NEEDS_REVIEW',
      records: [{ type: 'vendor_bill', id: 'bill-1', label: 'B0100000123', link: '/accounts-payable/bill-1' }],
      review: {
        bills: [],
        unread: [
          { attachmentId: 'h', fileName: 'IMG_0001.heic', reason: 'not_allowed' },
          { attachmentId: 'b', fileName: 'recibo.png', reason: 'unreadable_image' },
        ],
      },
    });
  });

  it('rejects a message with nothing a bill can be read from, saying why for each attachment', async () => {
    const { handler, capture } = build(suggestion());
    const outcome = await handler.handle({ ...message, attachments: [attached('h', 'IMG_0001.heic', sampleHeic(), 'image/heic')] });
    expect(capture.capture).not.toHaveBeenCalled();
    expect(outcome).toEqual({
      status: 'REJECTED',
      reason: 'inbound_mail.no_document',
      records: [],
      review: { unread: [{ attachmentId: 'h', fileName: 'IMG_0001.heic', reason: 'not_allowed' }] },
    });
  });

  it('never reads an attachment the scanner recognises as malware, and names it with why', async () => {
    // Judged again when the message is read: signatures published since it arrived count too.
    const scanner = new ScriptedScanner((bytes) =>
      bytes.equals(pdfCarryingEicar()) ? { outcome: 'infected', signature: 'Win.Test.EICAR_HDB-1' } : { outcome: 'clean' },
    );
    const { handler, capture } = build(suggestion(), [], { scanner });
    const outcome = await handler.handle({
      ...message,
      attachments: [attached('v', 'factura.pdf', pdfCarryingEicar(), 'application/pdf'), attached('a', 'f.pdf', samplePdf(), 'application/pdf')],
    });

    expect(capture.capture).toHaveBeenCalledTimes(1);
    expect(readDocument(capture).buffer.equals(samplePdf())).toBe(true);
    expect(outcome.review).toEqual({ bills: [], unread: [{ attachmentId: 'v', fileName: 'factura.pdf', reason: 'infected' }] });
  });

  it('fails the message, for the queue to try again, while the scanner gives no verdict', async () => {
    const { handler, capture, bills } = build(suggestion(), [], { scanner: unavailableScanner() });
    await expect(handler.handle(message)).rejects.toMatchObject({ status: 503, code: MALWARE_SCAN_UNAVAILABLE });
    expect(capture.capture).not.toHaveBeenCalled();
    expect(bills.create).not.toHaveBeenCalled();
  });

  it('reads a mailed photo as the form would: rewritten, upright and without where it was taken', async () => {
    const { handler, capture } = build(suggestion());
    const photo = await sampleJpeg({ width: 3000, height: 1200, orientation: 6, gps: true });

    await handler.handle({ ...message, attachments: [attached('p', 'recibo.jpg', photo, 'image/jpeg')] });

    const document = readDocument(capture);
    expect(document.buffer.equals(photo)).toBe(false);
    const read = await sharp(document.buffer).metadata();
    // Turned as the camera said (portrait), and no longer than the policy's longest side.
    expect([read.width, read.height]).toEqual([800, 2000]);
    expect(read.exif).toBeUndefined();
    expect(read.orientation).toBeUndefined();
  });

  // The electronic document is read field by field: neither a plan with AI nor the model has a part in it.
  describe('an electronic document needs no model', () => {
    const xml = attached('x', 'E310000000101.xml', electronicXml, 'text/xml');
    const printed = attached('p', 'E310000000101.pdf', samplePdf(), 'application/pdf');
    const another = attached('o', 'cotizacion.pdf', samplePdf(), 'application/pdf');
    const electronic = suggestion({ bill: { ...suggestion().bill, supplierFiscalNumber: 'E310000000101' } });
    const drafted = [{ type: 'vendor_bill', id: 'bill-1', label: 'B0100000123', link: '/accounts-payable/bill-1' }];

    it.each([
      ['the plan has no AI', { inPlan: false }],
      ['the model is not available', { available: false }],
    ])('is drafted when %s', async (_name, how) => {
      const { handler, capture } = build(suggestion(), [], { ...how, electronic });
      expect(await handler.handle({ ...message, attachments: [xml] })).toEqual({ status: 'PROCESSED', records: drafted });
      expect(capture.capture).not.toHaveBeenCalled();
    });

    it('keeps its printed copy with the bill, whichever comes first, and asks no model to read it again', async () => {
      const { handler, capture, bills } = build(suggestion(), [], { electronic });
      expect(await handler.handle({ ...message, attachments: [printed, xml] })).toEqual({ status: 'PROCESSED', records: drafted });
      expect(bills.create).toHaveBeenCalledTimes(1);
      expect(capture.capture).not.toHaveBeenCalled();
      expect(capture.attach).toHaveBeenCalledWith('org-1', 'bill-1', { id: 'staged-E310000000101.pdf' });
    });

    it.each([
      ['not_in_plan', { inPlan: false }],
      ['reader_unavailable', { available: false }],
    ])('names the other files nobody read: %s', async (reason, how) => {
      const { handler } = build(suggestion(), [], { ...how, electronic });
      expect(await handler.handle({ ...message, attachments: [another, xml] })).toEqual({
        status: 'NEEDS_REVIEW',
        records: drafted,
        review: { bills: [], unread: [{ attachmentId: 'o', fileName: 'cotizacion.pdf', reason }] },
      });
    });

    it('without one, a message waits for the model, or says that the plan does not read it', async () => {
      const waiting = build(suggestion(), [], { available: false });
      await expect(waiting.handler.handle(message)).rejects.toThrow('AI not available');
      expect(await build(suggestion(), [], { inPlan: false }).handler.handle(message)).toMatchObject({ status: 'REJECTED', reason: 'inbound_mail.not_in_plan' });
      expect(waiting.bills.create).not.toHaveBeenCalled();
    });
  });

  it('names every reason a read bill needs a person', () => {
    const doubtful = suggestion({
      documentKind: 'receipt',
      checks: { supplierDocument: { status: 'invalid', error: 'format', type: null, warnings: [] }, arithmetic: [{ kind: 'subtotal_tax_vs_total', computed: 1, total: 2 }], duplicateBillId: 'b', sameFileBillId: null, otherBuyerTaxId: null },
      lines: [{ description: 'x', quantity: 1, unitPrice: 1, total: 1, nature: null, taxRate: null, productId: null, expenseAccountId: null, matchedBy: null }],
    });
    expect(reviewReasons(doubtful)).toEqual(['not_a_bill', 'possible_duplicate', 'document_number', 'arithmetic', 'unmatched_lines']);
    expect(draftFrom(suggestion(), null)).not.toHaveProperty('purchaseOrderId');
  });

  it('drafts an electronic document with the rate and nature of its lines and its other taxes (QA-17)', () => {
    const base = suggestion();
    const dto = draftFrom(
      suggestion({
        source: 'ELECTRONIC_DOCUMENT',
        bill: { ...base.bill, exciseAmount: 100, otherTaxes: null },
        lines: [{ ...base.lines[0], nature: 'GOODS', taxRate: 0.18 }],
      }),
      null,
    );
    expect(dto).toMatchObject({ exciseAmount: 100, lines: [{ nature: 'GOODS', taxRate: 0.18 }] });
    expect(dto).not.toHaveProperty('otherTaxes');
    // One read before the lines carried them says nothing about either.
    expect(draftFrom(base, null).lines[0]).not.toHaveProperty('taxRate');
  });
});
