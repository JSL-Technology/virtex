import sharp from 'sharp';
import { OrderMailHandler, quoteFrom } from './order-mail.handler';
import { InboundMailAttachment, InboundMailHandlerRegistry, InboundMailMessage } from '../../contracts/inbound-mail/inbound-mail.contract';
import { AiAssistContent } from '../../contracts/ai/ai-assist.contract';
import { MALWARE_SCAN_UNAVAILABLE, UploadInspector } from '../../common/uploads/upload-inspector';
import type { MalwareScanner } from '../../common/uploads/scanning/malware-scanner';
import { sampleExe, sampleHeic, sampleHtml, sampleJpeg, samplePdf } from '../../common/uploads/testing/sample-files';
import { ScriptedScanner, notScanning, unavailableScanner } from '../../common/uploads/testing/scanners';
import { pdfCarryingEicar } from '../../common/uploads/testing/malware-samples';
import { fakeTenantDataSource } from '../../shared/tenancy/testing';

const message: InboundMailMessage = {
  id: 'msg-1',
  organizationId: 'org-1',
  purpose: 'ORDERS',
  from: 'compras@hotel.com',
  fromName: 'Hotel Bávaro',
  subject: 'Pedido semana 43',
  text: 'Favor enviar 12 paquetes de café molido 500 g y 2 sacos de azúcar refinada. Ref PO-77.',
  receivedAt: new Date(),
  attachments: [],
  mailboxOwnerUserId: 'owner-1',
};

/** An attachment as the mailbox kept it; `read` is watched, to see which ones were never read. */
const attached = (id: string, fileName: string, bytes: Buffer, mimeType: string): InboundMailAttachment & { read: jest.Mock } => ({
  id,
  fileName,
  mimeType,
  size: bytes.length,
  read: jest.fn(async () => bytes),
});

const catalogue = [
  { id: 'p1', name: 'Café molido 500 g', sku: 'CAF-500', barcode: null, price: 320 },
  { id: 'p3', name: 'Azúcar refinada 45 kg', sku: 'AZU-45', barcode: null, price: 2100 },
];

function build(
  customers: unknown[],
  items: Array<{ description: string; code: string | null; quantity: number; unit: string | null }>,
  isOrder = true,
  scanner: MalwareScanner = notScanning(),
) {
  const dataSource = fakeTenantDataSource();
  const query = jest.fn().mockResolvedValueOnce(customers).mockResolvedValueOnce(catalogue);
  (dataSource as unknown as { query: unknown }).query = query;
  const ai = {
    available: () => true,
    extract: jest.fn(async (request: { validate: (raw: unknown) => unknown }) => ({
      value: request.validate({ isOrder, items, requestedDate: '2026-10-30', customerReference: 'PO-77', notes: null }),
      requestId: 'r',
      model: 'm',
    })),
  };
  const quotes = { create: jest.fn(async () => ({ id: 'q-1', quoteNumber: 'COT-9' })) };
  const handler = new OrderMailHandler(new InboundMailHandlerRegistry(), ai as never, quotes as never, new UploadInspector(scanner), dataSource);
  return { handler, quotes, ai, dataSource };
}

/** What the model was given to read. */
const sentToModel = (ai: { extract: jest.Mock }) => (ai.extract.mock.calls[0] as unknown as [{ content: AiAssistContent[] }])[0].content;

const known = [{ id: 'c-1', name: 'Hotel Bávaro', ownerId: 'rep-1' }];

const items = [
  { description: 'café molido 500 g', code: null, quantity: 12, unit: 'paquete' },
  { description: 'azúcar refinada', code: null, quantity: 2, unit: 'saco' },
];

describe('OrderMailHandler', () => {
  it('turns a recognised customer\'s order into a draft quote at the customer’s prices, for the account owner', async () => {
    const { handler, quotes } = build([{ id: 'c-1', name: 'Hotel Bávaro', ownerId: 'rep-1' }], items);
    const outcome = await handler.handle(message);
    expect(outcome).toEqual({ status: 'PROCESSED', records: [{ type: 'quote', id: 'q-1', label: 'COT-9', link: '/quotes/q-1/edit' }] });
    const [dto, org, owner] = quotes.create.mock.calls[0] as unknown as [Record<string, unknown>, string, { id: string }];
    expect(org).toBe('org-1');
    expect(owner).toEqual({ id: 'rep-1' });
    expect(dto['lines']).toEqual([
      // No unit price: the quote prices them from the customer's list, then the catalogue (FAC-PL-01).
      { productId: 'p1', description: 'Café molido 500 g', quantity: 12 },
      { productId: 'p3', description: 'Azúcar refinada 45 kg', quantity: 2 },
    ]);
    expect(dto['notes']).toContain('Ref. PO-77');
  });

  it('leaves an order from an unknown sender, or with an item it cannot place, for a person', async () => {
    const { handler, quotes } = build([], [...items, { description: 'servilletas', code: null, quantity: 5, unit: null }]);
    const outcome = await handler.handle(message);
    expect(quotes.create).not.toHaveBeenCalled();
    const order = (outcome.review as { order: { reasons: string[]; items: Array<{ productId: string | null }> } }).order;
    expect(outcome.status).toBe('NEEDS_REVIEW');
    expect(order.reasons).toEqual(['unknown_customer', 'unmatched_items']);
    expect(order.items.map((item) => item.productId)).toEqual(['p1', 'p3', null]);
  });

  it('drops an e-mail that is not an order', async () => {
    const { handler } = build([{ id: 'c-1', name: 'H', ownerId: null }], [], false);
    expect(await handler.handle(message)).toMatchObject({ status: 'REJECTED', reason: 'inbound_mail.not_an_order' });
  });

  it('reads at most five attachments of a message, never even opens the rest, and names them', async () => {
    const { handler, ai } = build(known, items);
    const pdfs = Array.from({ length: 7 }, (_, index) => attached(`a${index}`, `pedido-${index}.pdf`, samplePdf(), 'application/pdf'));

    const outcome = await handler.handle({ ...message, attachments: pdfs });

    expect(sentToModel(ai).map((part) => part.type)).toEqual(['text', 'pdf', 'pdf', 'pdf', 'pdf', 'pdf']);
    expect(pdfs.map((pdf) => pdf.read.mock.calls.length)).toEqual([1, 1, 1, 1, 1, 0, 0]);
    // The quote is a draft either way; the two it left keep the message in front of a person.
    expect(outcome).toEqual({
      status: 'NEEDS_REVIEW',
      records: [{ type: 'quote', id: 'q-1', label: 'COT-9', link: '/quotes/q-1/edit' }],
      review: {
        unread: [
          { attachmentId: 'a5', fileName: 'pedido-5.pdf', reason: 'count' },
          { attachmentId: 'a6', fileName: 'pedido-6.pdf', reason: 'count' },
        ],
      },
    });
  });

  it('gives the model only what it can read: a photo at the size it reads, never a page or a program', async () => {
    const { handler, ai } = build(known, items);
    const photo = await sampleJpeg({ width: 4000, height: 3000, gps: true });

    const outcome = await handler.handle({
      ...message,
      attachments: [
        attached('p', 'pedido.jpg', photo, 'image/jpeg'),
        // Declared as a PDF by whoever sent it; its bytes are a program.
        attached('x', 'pedido.pdf', sampleExe(), 'application/pdf'),
        attached('w', 'pedido.html', sampleHtml(), 'text/html'),
      ],
    });

    const content = sentToModel(ai);
    expect(content.map((part) => part.type)).toEqual(['text', 'image']);
    const image = content[1] as Extract<AiAssistContent, { type: 'image' }>;
    expect(image.mediaType).toBe('image/jpeg');
    const sent = await sharp(Buffer.from(image.data, 'base64')).metadata();
    expect([sent.width, sent.height]).toEqual([1568, 1176]);
    expect(sent.exif).toBeUndefined();
    expect(outcome).toMatchObject({
      status: 'NEEDS_REVIEW',
      records: [{ type: 'quote', id: 'q-1' }],
      review: {
        unread: [
          { attachmentId: 'x', fileName: 'pedido.pdf', reason: 'not_allowed' },
          { attachmentId: 'w', fileName: 'pedido.html', reason: 'not_allowed' },
        ],
      },
    });
  });

  it('never gives the model an attachment the scanner recognises as malware, and names it with why', async () => {
    const scanner = new ScriptedScanner((bytes) =>
      bytes.equals(pdfCarryingEicar()) ? { outcome: 'infected', signature: 'Win.Test.EICAR_HDB-1' } : { outcome: 'clean' },
    );
    const { handler, ai } = build(known, items, true, scanner);

    const outcome = await handler.handle({
      ...message,
      attachments: [attached('v', 'pedido.pdf', pdfCarryingEicar(), 'application/pdf'), attached('a', 'pedido-2.pdf', samplePdf(), 'application/pdf')],
    });

    expect(sentToModel(ai).map((part) => part.type)).toEqual(['text', 'pdf']);
    expect(outcome).toMatchObject({ status: 'NEEDS_REVIEW', review: { unread: [{ attachmentId: 'v', fileName: 'pedido.pdf', reason: 'infected' }] } });
  });

  it('fails the message, for the queue to try again, while the scanner gives no verdict', async () => {
    const { handler, ai, quotes } = build(known, items, true, unavailableScanner());
    const attachments = [attached('a', 'pedido.pdf', samplePdf(), 'application/pdf')];
    await expect(handler.handle({ ...message, attachments })).rejects.toMatchObject({ status: 503, code: MALWARE_SCAN_UNAVAILABLE });
    expect(ai.extract).not.toHaveBeenCalled();
    expect(quotes.create).not.toHaveBeenCalled();
  });

  it('says what it could not read even of an e-mail that is not an order', async () => {
    const { handler } = build([{ id: 'c-1', name: 'H', ownerId: null }], [], false);
    const outcome = await handler.handle({ ...message, attachments: [attached('h', 'IMG_0002.heic', sampleHeic(), 'image/heic')] });
    expect(outcome).toEqual({
      status: 'REJECTED',
      reason: 'inbound_mail.not_an_order',
      records: [],
      review: { unread: [{ attachmentId: 'h', fileName: 'IMG_0002.heic', reason: 'not_allowed' }] },
    });
  });

  it('dates the quote on the company\'s calendar: an order mailed at 21:30 in Santo Domingo is a quote of that day', async () => {
    // Only the clock is faked; the handler's own timers and promises run as they do.
    jest.useFakeTimers({
      now: new Date('2026-10-22T01:30:00Z'),
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
    });
    try {
      const { handler, quotes, dataSource } = build(known, items);
      (dataSource.manager as unknown as { findOne: unknown }).findOne = async () => ({ id: 'org-1', country: 'DO', timezone: 'America/Santo_Domingo' });
      await handler.handle(message);
      const [dto] = quotes.create.mock.calls[0] as unknown as [Record<string, unknown>];
      expect(dto).toMatchObject({ issueDate: '2026-10-21', expiryDate: '2026-11-05' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('never prices the quote from the e-mail: the quote prices it (list, then catalogue)', () => {
    const dto = quoteFrom('c', { isOrder: true, items: [], requestedDate: null, customerReference: null, notes: 'urgente' }, [
      { description: 'x', quantity: 1, unit: null, product: { id: 'p', name: 'P', sku: null, barcode: null, price: 10 }, matchedBy: 'code' },
    ], message, '2026-10-22');
    expect(dto).toMatchObject({ issueDate: '2026-10-22', expiryDate: '2026-11-06', lines: [{ productId: 'p', quantity: 1 }] });
    expect(dto.lines[0].unitPrice).toBeUndefined();
  });
});
