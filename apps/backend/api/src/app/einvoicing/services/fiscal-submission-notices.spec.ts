import { FiscalSubmissionService } from './fiscal-submission.service';
import { AuthorityConductService } from './authority-conduct.service';
import { FiscalRegimeAdapter, FiscalTransmissionResult, RegimeNotConfigured } from '../regimes/fiscal-regime.types';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  newId,
  openAppRoleHarness,
  purgeFiscalRecords,
} from '../../common/database/testing/integration-db';
import { SelfIssuedPurchaseRegistry } from '../../contracts/fiscal-records/self-issued-purchase.contract';

/**
 * QA-25: who says what about a document. In the QA run the detail of a document read the same error
 * seven times under «Mensajes de DGII» — an error of this application's, for a document the DGII never
 * saw — and «No se pudo contactar a la autoridad fiscal…» beside its acceptance. The authority's words
 * are `messages`, from its latest answer; this application's are `notice`, one per cause, counted
 * when repeated and cleared when resolved; and each exchange keeps both on its attempt.
 *
 * The adapter answers as the regimes did before QA-25 where that matters — a catalogue key among the
 * messages — so the outbox is shown to sort out a regime that still speaks that way.
 */
describeWithDb('FiscalSubmissionService: the authority\'s words and our notices (QA-25)', () => {
  jest.setTimeout(60_000);
  let db: AppRoleHarness;
  let organizationId: string;
  let customerId: string;
  let service: FiscalSubmissionService;
  let next: () => Promise<FiscalTransmissionResult>;
  let failBuild: Error | null = null;

  const adapter: FiscalRegimeAdapter = {
    countryCode: 'MX',
    regime: 'CFDI 4.0',
    build: async () => {
      if (failBuild) throw failBuild;
      return { payload: '<cfdi/>', contentType: 'application/xml', documentKey: null };
    },
    loadCertificate: async () => ({ privateKeyPem: 'k', certificatePem: 'c' }),
    seal: (document) => ({ ...document, payload: '<cfdi Sello="x"/>' }),
    transmit: async () => next(),
    checkStatus: async () => next(),
  };
  const registry = { forCountry: (country: string | null) => ((country ?? '').toUpperCase() === 'MX' ? adapter : null) };

  const invoice = async () => {
    const id = await newId(db.admin);
    await db.admin.query(
      `INSERT INTO invoices (id, organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate", subtotal, tax, total,
                             total_in_base_currency, version, customer_id, status, fiscal_number, currency_code)
       VALUES ($1, $2, $3, 'QA Cliente', '2026-12-19', '2026-12-19', 100, 16, 116, 116, 1, $4, 'Pending', $5, 'MXN')`,
      [id, organizationId, `QA25-${id.slice(0, 8)}`, customerId, `B-${id.slice(0, 6)}`],
    );
    await db.uow.within(organizationId, () => db.uow.transaction((manager) => service.registerPending({ id, organizationId, fiscalNumber: 'B-1' } as never, 'MX', manager)));
    return id;
  };
  const row = async (invoiceId: string) =>
    (await db.admin.query(`SELECT id, status, messages, notice, last_error FROM fiscal_submissions WHERE invoice_id = $1`, [invoiceId]))[0];
  const attempts = async (submissionId: string) =>
    db.admin.query(`SELECT outcome, messages, notice FROM fiscal_submission_attempts WHERE submission_id = $1 ORDER BY started_at, attempt`, [submissionId]);
  const due = (invoiceId: string) => db.admin.query(`UPDATE fiscal_submissions SET next_attempt_at = NULL WHERE invoice_id = $1`, [invoiceId]);
  const runAgain = async (invoiceId: string) => {
    await due(invoiceId);
    return service.process(invoiceId, organizationId);
  };

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'einv-qa25');
    await db.admin.query(`UPDATE organizations SET country = 'MX' WHERE id = $1`, [organizationId]);
    [{ id: customerId }] = await db.admin.query(`INSERT INTO customers ("companyName", organization_id) VALUES ('QA Cliente', $1) RETURNING id`, [organizationId]);
    service = new FiscalSubmissionService(
      db.uow,
      registry as never,
      { t: (key: string) => key, translate: (key: string) => key } as never,
      { isConfigured: async () => true } as never,
      new AuthorityConductService(db.uow),
      new SelfIssuedPurchaseRegistry(),
    );
  });

  beforeEach(() => {
    failBuild = null;
  });

  afterAll(async () => {
    await purgeFiscalRecords(db.admin, [
      [`DELETE FROM fiscal_submissions WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM invoices WHERE organization_id = $1`, [organizationId]],
    ]);
    await db.admin.query(`DELETE FROM customers WHERE organization_id = $1`, [organizationId]);
    await dropTestOrganization(db.admin, organizationId);
  });

  it('an outage repeated seven times is one notice, counted; the acceptance clears it and shows only what the authority said', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      next = async () => ({ status: 'CONTINGENCY', messages: ['einvoicing.transport.authority_unreachable'] });
      await service.process(id, organizationId);
      const first = (await row(id)).notice;
      for (let attempt = 2; attempt <= 7; attempt++) await runAgain(id);

      const owed = await row(id);
      expect(owed.status).toBe('CONTINGENCY');
      // The authority was never reached: it said nothing, and nothing is shown as its words.
      expect(owed.messages).toEqual([]);
      expect(owed.notice).toMatchObject({ messageKey: 'einvoicing.transport.authority_unreachable', occurrences: 7, since: first.since });

      next = async () => ({ status: 'ACCEPTED', trackingId: 'UUID-QA25', messages: ['Comprobante timbrado'] });
      await runAgain(id);
      const accepted = await row(id);
      expect(accepted.status).toBe('ACCEPTED');
      expect(accepted.messages).toEqual(['Comprobante timbrado']);
      expect(accepted.notice).toBeNull();

      // Nothing is lost by showing only the latest: every exchange keeps what it heard and said.
      const ledger = await attempts(accepted.id);
      expect(ledger).toHaveLength(8);
      expect(ledger.slice(0, 7).every((attempt: { messages: string[]; notice: { messageKey: string } }) =>
        attempt.messages.length === 0 && attempt.notice?.messageKey === 'einvoicing.transport.authority_unreachable')).toBe(true);
      expect(ledger[7]).toMatchObject({ outcome: 'ACCEPTED', messages: ['Comprobante timbrado'], notice: null });
    }));

  it('a verdict replaces the words of the exchanges it supersedes; a silent status answer leaves them', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      next = async () => ({ status: 'PENDING', trackingId: 'TRK-QA25', messages: ['Recibido, en proceso'] });
      await service.process(id, organizationId);
      const sent = await row(id);
      expect(sent).toMatchObject({ status: 'SENT', messages: ['Recibido, en proceso'] });

      next = async () => ({ status: 'PENDING', trackingId: 'TRK-QA25', messages: [] });
      await due(id);
      await service.poll(sent.id, organizationId);
      expect((await row(id)).messages).toEqual(['Recibido, en proceso']);

      next = async () => ({ status: 'REJECTED', trackingId: 'TRK-QA25', messages: ['RFC del receptor inválido', 'RFC del receptor inválido'] });
      await due(id);
      await service.poll(sent.id, organizationId);
      const rejected = await row(id);
      expect(rejected.status).toBe('REJECTED');
      expect(rejected.messages).toEqual(['RFC del receptor inválido']);
    }));

  it('what is missing to send is this application\'s notice, in the reader\'s words, never the authority\'s', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      failBuild = new RegimeNotConfigured('CFDI 4.0', 'einvoicing.missing.mx.csd');
      await service.process(id, organizationId);
      const stored = await row(id);
      expect(stored.status).toBe('NOT_CONFIGURED');
      expect(stored.messages).toEqual([]);
      expect(stored.last_error).toBe('einvoicing.regime_not_configured');
      expect(stored.notice).toMatchObject({
        messageKey: 'einvoicing.regime_not_configured',
        params: { regime: 'CFDI 4.0', missing: { messageKey: 'einvoicing.missing.mx.csd', params: {} } },
        occurrences: 1,
      });
    }));

  it('an unforeseen failure of ours is quoted as one notice, however often it repeats, and a clean step clears it', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      failBuild = new Error('socket closed by peer');
      await service.process(id, organizationId);
      await runAgain(id);
      const failing = await row(id);
      expect(failing.status).toBe('ERROR');
      expect(failing.messages).toEqual([]);
      expect(failing.notice).toMatchObject({ messageKey: 'einvoicing.submission_step_failed', params: { detail: 'socket closed by peer' }, occurrences: 2 });

      failBuild = null;
      next = async () => ({ status: 'PENDING', trackingId: 'TRK-QA25-B', messages: [] });
      await runAgain(id);
      expect(await row(id)).toMatchObject({ status: 'SENT', notice: null, messages: [] });
    }));

  afterAll(() => db?.close());
});
