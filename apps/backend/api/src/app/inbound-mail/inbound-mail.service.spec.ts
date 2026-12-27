import { DataSource } from 'typeorm';
import { InboundMailService } from './inbound-mail.service';
import { InboundMailbox } from './entities/inbound-mailbox.entity';
import { InboundMessage } from './entities/inbound-message.entity';
import { InboundMailHandlerRegistry } from '../contracts/inbound-mail/inbound-mail.contract';
import { parseInboundMail } from './inbound-payload';
import { createTestOrganization, describeWithDb, dropTestOrganization, openTestDataSource } from '../common/database/testing/integration-db';
import { patchDataAccessForTenancy } from '../shared/tenancy/tenant-repository.patch';
import { withTenant } from '../shared/tenancy/tenant-job';
import { InspectedFile, MALWARE_SCAN_UNAVAILABLE, UploadInspector } from '../common/uploads/upload-inspector';
import { MalwareScanResult, MalwareScanUnavailable } from '../common/uploads/scanning/malware-scanner';
import { sampleDocm, sampleExe, sampleHtml, samplePdf, sampleXml } from '../common/uploads/testing/sample-files';
import { pdfCarryingEicar } from '../common/uploads/testing/malware-samples';
import { ScriptedScanner } from '../common/uploads/testing/scanners';
import { StorageReclaimer } from '../storage/storage-reclaimer.service';
import { environmentWith } from '../config/testing/environment';

// What TenancyModule installs in the application: repositories follow the tenant's connection.
patchDataAccessForTenancy();

/**
 * Receiving mail as the application's own role: the token in the address is the only way to the
 * company, row-level security holds everywhere else, the same message is received once, and a
 * purpose's module turns it into records that say they came by mail.
 */
const APP_PASSWORD = process.env['APP_DB_PASSWORD'];

(APP_PASSWORD ? describeWithDb : describe.skip)('InboundMailService (as virtex_app)', () => {
  // Removing the test company cascades through every table that refers to a company.
  jest.setTimeout(60_000);
  let admin: DataSource;
  let app: DataSource;
  let organizationId: string;
  let service: InboundMailService;
  let token: string;
  const registry = new InboundMailHandlerRegistry();
  const queued: unknown[] = [];
  const stored = new Map<string, Buffer>();
  const handled: string[] = [];
  let nextKey = 0;
  // What the scanner answers, test by test: every file is clean unless a test says otherwise.
  const everyFileClean = (): MalwareScanResult => ({ outcome: 'clean' });
  let verdict: (bytes: Buffer) => MalwareScanResult | MalwareScanUnavailable = everyFileClean;
  const scanner = new ScriptedScanner((bytes) => verdict(bytes));
  afterEach(() => (verdict = everyFileClean));

  beforeAll(async () => {
    admin = await openTestDataSource();
    organizationId = await createTestOrganization(admin, 'inbound-mail');
    app = await new DataSource({ ...(admin.options as object), username: 'virtex_app', password: APP_PASSWORD } as never).initialize();
    const storage = {
      upload: async (file: InspectedFile) => {
        const key = `k-${nextKey++}`;
        stored.set(key, file.buffer);
        return { storageKey: key, fileSize: file.size, mimeType: file.mimeType };
      },
      getStream: async (key: string) => ({ stream: (async function* () { yield stored.get(key)!; })(), fileSize: 0, mimeType: '' }),
      delete: async (key: string) => {
        stored.delete(key);
      },
    };
    registry.register({
      purpose: 'BILLS',
      handle: async (message) => {
        handled.push((await message.attachments[0].read()).toString());
        return { status: 'PROCESSED', records: [{ type: 'vendor_bill', id: '11111111-1111-4111-8111-111111111111', label: 'B01' }] };
      },
    });
    service = new InboundMailService(
      app.getRepository(InboundMailbox),
      app.getRepository(InboundMessage),
      app,
      storage as never,
      new StorageReclaimer(storage as never, app),
      new UploadInspector(scanner),
      registry,
      environmentWith({ INBOUND_MAIL_DOMAIN: 'in.virtex.test', INBOUND_MAIL_WEBHOOK_SECRET: 'x'.repeat(40) }),
      { add: async (_name: string, data: unknown) => queued.push(data) } as never,
    );
    // Created as an administrator would: inside the company's own tenant.
    await admin.query(`INSERT INTO inbound_mailboxes (organization_id, purpose, token, allowed_senders) VALUES ($1, 'BILLS', $2, '["@supplier.com"]')`, [
      organizationId,
      (token = 'abcdef0123456789abcdef0123456789'),
    ]);
  });

  afterAll(async () => {
    if (app?.isInitialized) await app.destroy();
    await dropTestOrganization(admin, organizationId);
  });

  const mail = (overrides: Record<string, unknown> = {}) =>
    parseInboundMail({
      to: [`bills+${token}@in.virtex.test`],
      from: 'Ana <ana@supplier.com>',
      subject: 'Factura',
      messageId: '<m1@supplier.com>',
      text: 'adjunta',
      attachments: [{ fileName: 'f.pdf', contentType: 'application/pdf', contentBase64: samplePdf().toString('base64') }],
      ...overrides,
    });

  it('sees no mailbox without a tenant, but finds one by its exact token', async () => {
    expect((await app.query(`SELECT count(*)::int AS n FROM inbound_mailboxes`))[0].n).toBe(0);
    const [found] = await app.query(`SELECT * FROM inbound_mailbox_by_token($1)`, [token]);
    expect(found).toMatchObject({ organization_id: organizationId, purpose: 'BILLS' });
    expect(await app.query(`SELECT * FROM inbound_mailbox_by_token($1)`, ['nope'])).toEqual([]);
  });

  it('refuses an unknown address, a sender not on the list and a forged sender', async () => {
    expect(await service.receive(mail({ to: ['bills+ffffffffffffffffffffffffffffffff@in.virtex.test'] }))).toEqual({ accepted: false, reason: 'unknown_mailbox' });
    expect(await service.receive(mail({ from: 'x@evil.com' }))).toEqual({ accepted: false, reason: 'sender_not_allowed' });
    expect(await service.receive(mail({ authentication: { spf: 'fail' } }))).toEqual({ accepted: false, reason: 'not_authenticated' });
  });

  it('stores a message once, queues it, and hands it to its purpose', async () => {
    const first = await service.receive(mail());
    const again = await service.receive(mail());
    expect(first).toMatchObject({ accepted: true, duplicate: false });
    expect(again).toMatchObject({ accepted: true, duplicate: true });
    expect(queued).toHaveLength(1);
    const messageId = (first as { messageId: string }).messageId;

    await service.process(organizationId, messageId, true);
    expect(handled).toEqual([samplePdf().toString()]);
    const [row] = await admin.query(`SELECT status, records FROM inbound_messages WHERE id = $1`, [messageId]);
    expect(row.status).toBe('PROCESSED');
    const [provenance] = await admin.query(`SELECT source, detail FROM ai_record_provenance WHERE organization_id = $1 AND entity_id = $2`, [
      organizationId,
      '11111111-1111-4111-8111-111111111111',
    ]);
    expect(provenance).toMatchObject({ source: 'AI_MAIL', detail: { inboundMessageId: messageId, from: 'ana@supplier.com' } });
  });

  it('returns an archived message as it was, and one archived before it was read is read after all', async () => {
    const tenant = <T>(work: () => Promise<T>) => withTenant(app, organizationId, work);
    const received = (await service.receive(mail({ messageId: '<archived-1@supplier.com>' }))) as { messageId: string };
    const status = async () => (await admin.query(`SELECT status, resolved_by_user_id AS "by" FROM inbound_messages WHERE id = $1`, [received.messageId]))[0];
    const somebody = '22222222-2222-4222-8222-222222222222';

    // Nothing to take back while it is in the inbox.
    await expect(tenant(() => service.restore(organizationId, 'BILLS', received.messageId))).rejects.toMatchObject({ messageKey: 'inbound_mail.not_archived' });

    await tenant(() => service.dismiss(organizationId, 'BILLS', received.messageId, somebody));
    expect(await status()).toEqual({ status: 'DISMISSED', by: somebody });
    const before = queued.length;
    await service.process(organizationId, received.messageId, true);
    expect((await status()).status).toBe('DISMISSED');

    await tenant(() => service.restore(organizationId, 'BILLS', received.messageId));
    expect(await status()).toEqual({ status: 'RECEIVED', by: null });
    expect(queued).toHaveLength(before + 1);

    await service.process(organizationId, received.messageId, true);
    await tenant(() => service.dismiss(organizationId, 'BILLS', received.messageId, somebody));
    // Archived twice — two windows — keeps what it was the first time.
    await tenant(() => service.dismiss(organizationId, 'BILLS', received.messageId, somebody));
    await expect(tenant(() => service.restore(organizationId, 'BILLS', received.messageId))).resolves.toMatchObject({ status: 'PROCESSED' });
    expect(queued).toHaveLength(before + 1);
  });

  it('gives a purpose one address however many windows ask for it, and replaces it only when told to', async () => {
    const orders = <T>(work: () => Promise<T>) => withTenant(app, organizationId, work);
    await expect(orders(() => service.rotate(organizationId, 'ORDERS'))).rejects.toMatchObject({ messageKey: 'inbound_mail.mailbox_not_found' });
    const somebody = null as never;
    const [first, second] = await Promise.all([
      orders(() => service.create(organizationId, 'ORDERS', somebody)),
      orders(() => service.create(organizationId, 'ORDERS', somebody)),
    ]);
    expect(first.address).toMatch(/^orders\+[0-9a-f]{32}@in\.virtex\.test$/);
    expect(second.address).toBe(first.address);
    expect((await orders(() => service.rotate(organizationId, 'ORDERS'))).address).not.toBe(first.address);
  });

  it('does not archive a message while it is being read', async () => {
    const received = (await service.receive(mail({ messageId: '<archived-2@supplier.com>' }))) as { messageId: string };
    await admin.query(`UPDATE inbound_messages SET status = 'PROCESSING' WHERE id = $1`, [received.messageId]);
    await expect(
      withTenant(app, organizationId, () => service.dismiss(organizationId, 'BILLS', received.messageId, '22222222-2222-4222-8222-222222222222')),
    ).rejects.toMatchObject({ messageKey: 'inbound_mail.still_processing' });
  });

  const attachment = (fileName: string, contentType: string, bytes: Buffer) => ({ fileName, contentType, contentBase64: bytes.toString('base64') });
  const saved = async (messageId: string) =>
    (await admin.query(`SELECT attachments, skipped_attachments FROM inbound_messages WHERE id = $1`, [messageId]))[0] as {
      attachments: Array<{ fileName: string; mimeType: string; size: number; storageKey: string }>;
      skipped_attachments: Array<{ fileName: string; reason: string }>;
    };

  it('keeps each attachment as what its bytes are, and lists the ones it did not keep with why', async () => {
    const result = await service.receive(
      mail({
        messageId: '<m2@supplier.com>',
        attachments: [
          // A PDF its mail program declared as anything at all, and named without an extension.
          attachment('factura', 'application/octet-stream', samplePdf()),
          attachment('factura.pdf', 'application/pdf', sampleHtml()),
          attachment('pago.pdf.exe', 'application/pdf', sampleExe()),
          attachment('pedido.docm', 'application/vnd.ms-word.document.macroEnabled.12', sampleDocm()),
          attachment('vacio.pdf', 'application/pdf', Buffer.alloc(0)),
        ],
      }),
    );
    const messageId = (result as { messageId: string }).messageId;

    const row = await saved(messageId);
    expect(row.attachments).toEqual([expect.objectContaining({ fileName: 'factura.pdf', mimeType: 'application/pdf', size: samplePdf().length })]);
    expect(stored.get(row.attachments[0].storageKey)?.equals(samplePdf())).toBe(true);
    expect(row.skipped_attachments).toEqual([
      { fileName: 'factura.pdf', reason: 'not_allowed' },
      { fileName: 'pago.pdf.exe', reason: 'not_allowed' },
      { fileName: 'pedido.docm', reason: 'macros' },
      { fileName: 'vacio.pdf', reason: 'empty' },
    ]);
    // The inbox shows them beside the message.
    const listed = (await withTenant(app, organizationId, () => service.list(organizationId, 'BILLS'))).find((message) => message.id === messageId);
    expect(listed?.skippedAttachments).toEqual(row.skipped_attachments);
  });

  it('receives a message whose every attachment was refused, so the inbox can say what was sent', async () => {
    const result = await service.receive(mail({ messageId: '<m3@supplier.com>', text: '', attachments: [attachment('pago.exe', 'application/pdf', sampleExe())] }));
    expect(result).toMatchObject({ accepted: true, duplicate: false });
    const row = await saved((result as { messageId: string }).messageId);
    expect(row.attachments).toEqual([]);
    expect(row.skipped_attachments).toEqual([{ fileName: 'pago.exe', reason: 'not_allowed' }]);
  });

  it('keeps at most ten attachments of a message, and names the ones beyond', async () => {
    const pdfs = Array.from({ length: 12 }, (_, index) => attachment(`f-${index}.pdf`, 'application/pdf', samplePdf()));
    const result = await service.receive(mail({ messageId: '<m4@supplier.com>', attachments: pdfs }));
    const row = await saved((result as { messageId: string }).messageId);
    expect(row.attachments.map((kept) => kept.fileName)).toEqual(pdfs.slice(0, 10).map((pdf) => pdf.fileName));
    expect(row.skipped_attachments).toEqual([
      { fileName: 'f-10.pdf', reason: 'count' },
      { fileName: 'f-11.pdf', reason: 'count' },
    ]);
  });

  it('receives the same message delivered twice at once only once, and keeps no attachment of the other', async () => {
    const twice = mail({ messageId: '<m5@supplier.com>' });
    const results = await Promise.all([service.receive(twice), service.receive(twice)]);

    const ids = results.map((result) => (result as { messageId: string }).messageId);
    expect(new Set(ids).size).toBe(1);
    expect(results.map((result) => (result as { duplicate: boolean }).duplicate).sort()).toEqual([false, true]);
    // Every object in storage belongs to a message that was received.
    const rows: Array<{ attachments: Array<{ storageKey: string }> }> = await admin.query(`SELECT attachments FROM inbound_messages WHERE organization_id = $1`, [
      organizationId,
    ]);
    const referenced = new Set(rows.flatMap((row) => row.attachments.map((kept) => kept.storageKey)));
    expect([...stored.keys()].filter((key) => !referenced.has(key))).toEqual([]);
  });

  it('keeps no attachment the scanner recognises as malware, and lists it with why', async () => {
    verdict = (bytes) => (bytes.equals(pdfCarryingEicar()) ? { outcome: 'infected', signature: 'Win.Test.EICAR_HDB-1' } : { outcome: 'clean' });
    const result = await service.receive(
      mail({
        messageId: '<m6@supplier.com>',
        attachments: [attachment('factura.pdf', 'application/pdf', pdfCarryingEicar()), attachment('recibo.pdf', 'application/pdf', samplePdf())],
      }),
    );
    expect(result).toMatchObject({ accepted: true, duplicate: false });

    const row = await saved((result as { messageId: string }).messageId);
    expect(row.attachments.map((kept) => kept.fileName)).toEqual(['recibo.pdf']);
    expect(row.skipped_attachments).toEqual([{ fileName: 'factura.pdf', reason: 'infected' }]);
    expect([...stored.values()].some((bytes) => bytes.equals(pdfCarryingEicar()))).toBe(false);
  });

  it('receives nothing while the scanner gives no verdict, so the sender’s server delivers it again', async () => {
    // The first attachment is judged and stored; the scanner stops answering at the second.
    verdict = (bytes) => (bytes.equals(sampleXml()) ? new MalwareScanUnavailable('no answer within 30000 ms') : { outcome: 'clean' });
    const before = new Set(stored.keys());
    const delivery = mail({
      messageId: '<m7@supplier.com>',
      attachments: [attachment('uno.pdf', 'application/pdf', samplePdf()), attachment('dos.xml', 'application/xml', sampleXml())],
    });
    await expect(service.receive(delivery)).rejects.toMatchObject({ status: 503, code: MALWARE_SCAN_UNAVAILABLE });

    const [{ n }] = await admin.query(`SELECT count(*)::int AS n FROM inbound_messages WHERE organization_id = $1 AND message_id = $2`, [
      organizationId,
      '<m7@supplier.com>',
    ]);
    expect(n).toBe(0);
    // What was stored before the scanner stopped answering is gone again.
    expect([...stored.keys()].filter((key) => !before.has(key))).toEqual([]);

    // Delivered again once the scanner answers: received whole.
    verdict = everyFileClean;
    expect(await service.receive(delivery)).toMatchObject({ accepted: true, duplicate: false });
  });
});
