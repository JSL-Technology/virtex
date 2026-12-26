import { FiscalSubmissionService, visibleSubmission } from './fiscal-submission.service';
import { AuthorityConductService } from './authority-conduct.service';
import { FiscalRejectionService } from './fiscal-rejection.service';
import { FiscalSubmission } from '../entities/fiscal-submission.entity';
import { UnreceivedCause } from '../entities/fiscal-submission-rejection.entity';
import { FiscalRegimeAdapter, FiscalTransmissionResult } from '../regimes/fiscal-regime.types';
import { DgiiCredentialsRefusedError } from '../regimes/do/dgii-error-message';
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
 * The DGII answers in Spanish; a company may work in English or Portuguese. What it said is kept as
 * it said it, with the code it sent beside each message, and served with the key that says it in the
 * reader's language wherever the market's catalogue recognises it — on the document, on each
 * exchange, on an archived rejection and on a suspension of the exchange. A message cited inside a
 * notice of this application's is cited, never pasted in Spanish into an English sentence.
 */
describeWithDb('FiscalSubmissionService: the DGII\'s messages, for a reader of any language', () => {
  jest.setTimeout(60_000);
  let db: AppRoleHarness;
  let organizationId: string;
  let customerId: string;
  let service: FiscalSubmissionService;
  let rejections: FiscalRejectionService;
  let next: () => Promise<FiscalTransmissionResult>;

  const adapter: FiscalRegimeAdapter = {
    countryCode: 'DO',
    regime: 'DGII e-CF',
    build: async () => ({ payload: '<ECF/>', contentType: 'application/xml', documentKey: null }),
    loadCertificate: async () => ({ privateKeyPem: 'k', certificatePem: 'c' }),
    seal: (document) => ({ ...document, payload: '<ECF><Signature/></ECF>' }),
    transmit: async () => next(),
    checkStatus: async () => next(),
  };
  const registry = { forCountry: (country: string | null) => ((country ?? '').toUpperCase() === 'DO' ? adapter : null) };

  const invoice = async () => {
    const id = await newId(db.admin);
    await db.admin.query(
      `INSERT INTO invoices (id, organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate", subtotal, tax, total,
                             total_in_base_currency, version, customer_id, status, fiscal_number, currency_code)
       VALUES ($1, $2, $3, 'QA Cliente', '2026-12-19', '2026-12-19', 100, 18, 118, 118, 1, $4, 'Pending', $5, 'DOP')`,
      [id, organizationId, `MSG-${id.slice(0, 8)}`, customerId, `E31${id.replace(/\D/g, '').padEnd(10, '0').slice(0, 10)}`],
    );
    await db.uow.within(organizationId, () => db.uow.transaction((manager) => service.registerPending({ id, organizationId, fiscalNumber: 'E310000000001' } as never, 'DO', manager)));
    return id;
  };
  const submissionOf = async (invoiceId: string) =>
    db.admin.getRepository(FiscalSubmission).findOneOrFail({ where: { invoiceId, organizationId } });
  const due = (invoiceId: string) => db.admin.query(`UPDATE fiscal_submissions SET next_attempt_at = NULL WHERE invoice_id = $1`, [invoiceId]);
  const settings = async () =>
    (await db.admin.query(`SELECT * FROM fiscal_regime_settings WHERE organization_id = $1 AND country_code = 'DO'`, [organizationId]))[0];

  const SIGNATURE = 'Certificado y/o firma inválida.';
  const UNKNOWN = 'El campo FechaVencimientoSecuencia no corresponde a la secuencia.';
  const NOT_DELEGATED = 'El RNC del certificado no está delegado para realizar transacciones para el RNC: 131880738';

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'einv-msgs');
    await db.admin.query(`UPDATE organizations SET country = 'DO' WHERE id = $1`, [organizationId]);
    [{ id: customerId }] = await db.admin.query(`INSERT INTO customers ("companyName", organization_id) VALUES ('QA Cliente', $1) RETURNING id`, [organizationId]);
    service = new FiscalSubmissionService(
      db.uow,
      registry as never,
      { t: (key: string) => key, translate: (key: string) => key } as never,
      { isConfigured: async () => true } as never,
      new AuthorityConductService(db.uow),
      new SelfIssuedPurchaseRegistry(),
    );
    rejections = new FiscalRejectionService(db.uow, {} as never);
  });

  afterEach(async () => {
    // Each test starts with the exchange open: lifted as a person lifts it, in the company's unit of
    // work. A failure here is the next test's wrong start, so it is not swallowed.
    await db.uow.within(organizationId, () => service.resumeAuthority(organizationId, 'DO'));
  });

  afterAll(async () => {
    await purgeFiscalRecords(db.admin, [
      [`DELETE FROM fiscal_submission_rejections WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM fiscal_submissions WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM invoices WHERE organization_id = $1`, [organizationId]],
    ]);
    await db.admin.query(`DELETE FROM customers WHERE organization_id = $1`, [organizationId]);
    await dropTestOrganization(db.admin, organizationId);
  });

  it('a rejection keeps the DGII\'s words and codes, and serves each in the reader\'s words where the catalogue knows it', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      next = async () => ({
        status: 'REJECTED',
        trackingId: 'TRK-MSG-1',
        messages: [SIGNATURE, UNKNOWN],
        messageCodes: { [SIGNATURE]: '1', [UNKNOWN]: '612', 'A message it did not keep': '9' },
      });
      await service.process(id, organizationId);

      const rejected = await submissionOf(id);
      expect(rejected.messages).toEqual([SIGNATURE, UNKNOWN]);
      // A code never outlives its words: only those of the words kept.
      expect(rejected.messageCodes).toEqual({ [SIGNATURE]: '1', [UNKNOWN]: '612' });
      expect(visibleSubmission(rejected).authorityMessages).toEqual([
        { text: SIGNATURE, code: '1', language: 'es', messageKey: 'einvoicing.do.authority_message.signature_invalid', params: {} },
        { text: UNKNOWN, code: '612', language: 'es', messageKey: null, params: {} },
      ]);

      // Each exchange keeps its own, and is served the same way.
      const { attempts } = await service.history(rejected.id, organizationId);
      const last = attempts[attempts.length - 1];
      expect(last.messageCodes).toEqual({ [SIGNATURE]: '1', [UNKNOWN]: '612' });
      expect(last.authorityMessages.map((message) => message.messageKey)).toEqual(['einvoicing.do.authority_message.signature_invalid', null]);

      // The archive of the attempt that did not stand keeps them too.
      await db.uow.transaction((manager) => rejections.archive(manager, rejected, UnreceivedCause.REJECTED));
      const [archived] = await rejections.history(organizationId, { invoiceId: id });
      expect(archived.messageCodes).toEqual({ [SIGNATURE]: '1', [UNKNOWN]: '612' });
      expect(archived.authorityMessages[0]).toMatchObject({ code: '1', messageKey: 'einvoicing.do.authority_message.signature_invalid' });
      expect(archived.authorityMessages[1]).toMatchObject({ code: '612', messageKey: null, text: UNKNOWN });
    }));

  it('an answer that says nothing leaves the words and their codes; a verdict without words clears both', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      next = async () => ({ status: 'PENDING', trackingId: 'TRK-MSG-2', messages: ['En proceso'], messageCodes: { 'En proceso': '3' } });
      await service.process(id, organizationId);
      const sent = await submissionOf(id);
      expect(sent.messageCodes).toEqual({ 'En proceso': '3' });

      next = async () => ({ status: 'PENDING', trackingId: 'TRK-MSG-2', messages: [] });
      await due(id);
      await service.poll(sent.id, organizationId);
      expect((await submissionOf(id)).messageCodes).toEqual({ 'En proceso': '3' });

      next = async () => ({ status: 'ACCEPTED', trackingId: 'TRK-MSG-2', messages: [] });
      await due(id);
      await service.poll(sent.id, organizationId);
      const accepted = await submissionOf(id);
      expect(accepted.messages).toEqual([]);
      expect(accepted.messageCodes).toEqual({});
    }));

  it('refused credentials keep the DGII\'s words one by one on the suspension, worded for the reader', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      next = async () => ({ status: 'NOT_CONFIGURED', messages: [NOT_DELEGATED], credentialsRefused: true });
      await service.process(id, organizationId);

      const stored = await settings();
      expect(stored.authority_suspension_messages).toEqual([NOT_DELEGATED]);
      const suspension = await service.authoritySuspension(organizationId, 'DO');
      expect(suspension?.authorityMessages).toEqual([
        {
          text: NOT_DELEGATED,
          code: null,
          language: 'es',
          messageKey: 'einvoicing.do.authority_message.certificate_not_delegated_for',
          params: { rnc: '131880738' },
        },
      ]);
    }));

  it('a refusal in which the DGII said nothing keeps no words of its own: no placeholder is taken for them', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      next = async () => ({ status: 'NOT_CONFIGURED', messages: [], credentialsRefused: true });
      await service.process(id, organizationId);

      const stored = await settings();
      expect(stored.authority_suspended_at).not.toBeNull();
      expect(stored.authority_suspension_messages).toEqual([]);
      // It was «credentials refused», in English, shown to every reader as if the DGII had said it.
      expect(stored.authority_suspension_reason).toBeNull();
      expect((await service.authoritySuspension(organizationId, 'DO'))?.authorityMessages).toEqual([]);
    }));

  it('a notice that cites the DGII cites each message, so the reader\'s language words it, instead of pasting the Spanish', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      next = async () => {
        throw new DgiiCredentialsRefusedError([NOT_DELEGATED, UNKNOWN]);
      };
      await service.process(id, organizationId);

      const refused = await submissionOf(id);
      expect(refused.messages).toEqual([NOT_DELEGATED, UNKNOWN]);
      expect(refused.notice).toMatchObject({
        messageKey: 'einvoicing.do.authority_refused_credentials',
        params: {
          detail: [
            { messageKey: 'einvoicing.do.authority_message.certificate_not_delegated_for', params: { rnc: '131880738' } },
            { messageKey: 'einvoicing.authority_said_verbatim', params: { text: UNKNOWN } },
          ],
        },
      });
      expect((await settings()).authority_suspension_messages).toEqual([NOT_DELEGATED, UNKNOWN]);
    }));

  afterAll(() => db?.close());
});
