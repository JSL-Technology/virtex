import {
  AppRoleHarness,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
  purgeFiscalRecords,
} from './common/database/testing/integration-db';
import { createTestTaxpayer, uniqueTestTaxId } from './common/database/testing/test-taxpayer';
import { testSigningCertificate } from './common/testing/test-signing-certificate';
import { ReceivedDocumentAnswerRegistry } from './contracts/fiscal-records/received-document-answer.contract';
import {
  ReceivedAuthorityStatus,
  ReceivedDocumentVerifierRegistry,
  type ReceivedVerification,
} from './contracts/fiscal-records/received-document-verification.contract';
import { ReceivedBillsService } from './accounts-payable/received-bills.service';
import { FiscalCounterpartyDelivery } from './einvoicing/entities/fiscal-counterparty-delivery.entity';
import { CounterpartyVerdict, FiscalDocumentEvent } from './einvoicing/entities/fiscal-document-event.entity';
import { ReceivedFiscalDocument } from './einvoicing/entities/received-fiscal-document.entity';
import { SigningCertificate } from './einvoicing/entities/signing-certificate.entity';
import { FiscalDelivery } from './einvoicing/entities/fiscal-submission-attempt.entity';
import { CounterpartyServiceError } from './einvoicing/regimes/do/dgii-counterparty-client';
import { DgiiCounterpartyDeliveryService } from './einvoicing/regimes/do/dgii-counterparty-delivery.service';
import { DgiiTransportError } from './einvoicing/regimes/do/dgii-delivery';
import { DgiiEventTransmission } from './einvoicing/regimes/do/dgii-event-transmission';
import { DgiiEventXmlBuilder } from './einvoicing/regimes/do/dgii-event-xml.builder';
import { DgiiReceivedAnswersService } from './einvoicing/regimes/do/dgii-received-answers.service';
import { DgiiSchemaValidatorService } from './einvoicing/regimes/do/dgii-schema-validator.service';
import type { DgiiReceptionResult } from './einvoicing/regimes/do/dgii-transport.service';
import { EcfSignerService } from './einvoicing/regimes/do/ecf-signer.service';
import { CertificateVaultService } from './einvoicing/services/certificate-vault.service';
import { ReceivedDocumentAnswersService } from './einvoicing/services/received-document-answers.service';

/**
 * The company's answer to a supplier's e-CF, end to end against the migrated schema (QA-16):
 * «la respuesta que el comprador deberá enviar al emisor … de la cual deberá expedir una copia a la
 * DGII» (*Formato Aprobación Comercial* v1.0, §1). It used to reach the DGII alone.
 *
 * Purchasing and electronic invoicing meet here, which is why this spec belongs to neither: in the
 * product they do so only through `ReceivedDocumentAnswerRegistry`. The signature, the XSD, the
 * outbox and the locks are the real ones; the DGII and the supplier's service are test doubles.
 */
describeWithDb('the answer to a supplier’s e-CF: to the supplier, with a copy to the DGII', () => {
  jest.setTimeout(120_000);

  // The company's RNC is drawn for this run, and its certificate made for it: the RNC of a file on
  // disk was shared with another suite, which then could not run at once (`UQ_organizations_tax_id_country`).
  // The supplier is a counterparty, no company of the database.
  const COMPANY = uniqueTestTaxId('DO');
  const SUPPLIER = '131190316';
  const PASSWORD = 'virtex-pruebas';
  const APPROVED: DgiiReceptionResult = { estado: 'Aceptado', mensajes: [], raw: { estado: 'Aprobación comercial aprobada', codigo: '1', mensaje: [] } };
  const REFUSED: DgiiReceptionResult = {
    estado: 'Rechazado',
    mensajes: ['Certificado y/o firma inválida.'],
    raw: { estado: 'Aprobación comercial rechazada', codigo: '2', mensaje: ['Certificado y/o firma inválida.'] },
  };

  const vault = new CertificateVaultService({
    get: (key: string) => (key === 'SIGNING_CERT_ENCRYPTION_KEY' ? 'clave-de-prueba-para-certificados' : undefined),
  } as never);
  const signer = new EcfSignerService();
  const schema = new DgiiSchemaValidatorService();
  const toDgii = jest.fn<Promise<DgiiReceptionResult>, [string, string, string, string, string]>();
  const toSupplier = jest.fn();
  const lookup = jest.fn();
  const verify = jest.fn<Promise<ReceivedVerification>, [string, string]>();

  let db: AppRoleHarness;
  let organizationId: string;
  let supplierId: string;
  let answers: ReceivedDocumentAnswersService;
  let dgii: DgiiReceivedAnswersService;
  let bills: ReceivedBillsService;
  let counter = 0;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    ({ id: organizationId } = await createTestTaxpayer(db.admin, 'QA-ACECF', { taxId: COMPANY }));
    await db.admin.query(`UPDATE organizations SET timezone = 'America/Santo_Domingo' WHERE id = $1`, [organizationId]);
    await db.admin.getRepository(SigningCertificate).save({
      organizationId,
      regime: 'DGII',
      alias: 'Firma de prueba',
      // Issued to the company's RNC, as the upload reads it from the certificate (L-16).
      holderTaxId: COMPANY,
      holderKind: 'company',
      encryptedPfx: await vault.encrypt(testSigningCertificate({ country: 'DO', taxId: COMPANY, name: 'Receptor de Prueba SRL', password: PASSWORD })),
      encryptedPassword: await vault.encrypt(PASSWORD),
      isActive: true,
      notAfter: new Date(Date.now() + 86_400_000),
    } as Partial<SigningCertificate>);
    [{ id: supplierId }] = await db.admin.query(
      `INSERT INTO suppliers (organization_id, name, "taxId", country, identity_document_type_code, identity_document_country)
       VALUES ($1, 'Ferretería Pérez & Hijos', $2, 'DO', 'RNC', 'DO') RETURNING id`,
      [organizationId, SUPPLIER],
    );

    const registry = new ReceivedDocumentAnswerRegistry();
    const deliveries = new DgiiCounterpartyDeliveryService(
      db.uow,
      vault,
      { lookup } as never,
      { deliverApproval: toSupplier } as never,
      signer,
      schema,
      { get: () => undefined } as never,
    );
    dgii = new DgiiReceivedAnswersService(
      db.uow.getRepository(FiscalDocumentEvent),
      db.uow.getRepository(ReceivedFiscalDocument),
      new DgiiEventTransmission(
        db.uow.getRepository(FiscalDocumentEvent),
        db.uow.getRepository(SigningCertificate),
        db.uow.getRepository('Organization') as never,
        vault,
        { getToken: async () => 'token', invalidate: async () => undefined } as never,
        db.uow,
      ),
      signer,
      new DgiiEventXmlBuilder(),
      schema,
      { sendCommercialApproval: toDgii } as never,
      deliveries,
      registry,
      db.uow,
    );
    answers = new ReceivedDocumentAnswersService(
      db.uow.getRepository(FiscalDocumentEvent),
      db.uow.getRepository(FiscalCounterpartyDelivery),
      db.uow.getRepository(ReceivedFiscalDocument),
      { forCountry: (country: string) => (country === 'DO' ? { receivedAnswers: dgii } : null) } as never,
      { verify } as never,
      registry,
    );
    answers.onModuleInit();
    bills = new ReceivedBillsService(db.uow, {} as never, {} as never, new ReceivedDocumentVerifierRegistry(), registry);
    bills.onModuleInit();
  });

  beforeEach(() => {
    toDgii.mockReset().mockResolvedValue(APPROVED);
    toSupplier.mockReset().mockResolvedValue({ status: 200, body: '', endpoint: 'https://proveedor.example.do/fe/aprobacioncomercial/api/ecf' });
    lookup.mockReset().mockResolvedValue({
      rnc: SUPPLIER,
      name: 'Ferretería Pérez & Hijos',
      receptionUrl: 'https://proveedor.example.do',
      approvalUrl: 'https://proveedor.example.do',
      authenticationUrl: null,
    });
    verify.mockReset().mockResolvedValue({ checked: true, status: ReceivedAuthorityStatus.ACCEPTED, checkedAt: new Date() });
  });

  afterAll(async () => {
    if (db?.admin.isInitialized) {
      await purgeFiscalRecords(db.admin, [
        ['DELETE FROM fiscal_counterparty_deliveries WHERE organization_id = $1', [organizationId]],
        ['DELETE FROM fiscal_document_events WHERE organization_id = $1', [organizationId]],
        ['DELETE FROM received_fiscal_documents WHERE organization_id = $1', [organizationId]],
        ['DELETE FROM vendor_bills WHERE organization_id = $1', [organizationId]],
      ]);
    }
    await dropTestOrganization(db.admin, organizationId);
  });

  /** An e-CF the receptor accepted from the supplier; returns its id and number. */
  async function received({ type = '31', buyer = COMPANY }: { type?: string; buyer?: string } = {}): Promise<{ id: string; number: string }> {
    const number = `E${type}${String(++counter).padStart(10, '0')}`;
    const [row] = await db.admin.query(
      `INSERT INTO received_fiscal_documents (organization_id, country_code, kind, issuer_tax_id, issuer_name, buyer_tax_id, document_number,
                                              document_type, issue_date, total, status, payload)
       VALUES ($1, 'DO', 'FISCAL_DOCUMENT', $2, 'Ferretería Pérez & Hijos', $3, $4, $5, '2026-09-05', 1180.50, 'RECEIVED', '<ECF/>') RETURNING id`,
      [organizationId, SUPPLIER, buyer, number, type],
    );
    return { id: row.id, number };
  }

  const recordBill = (number: string) =>
    db.admin.query(
      `INSERT INTO vendor_bills (organization_id, vendor_id, supplier_fiscal_number, date, "dueDate", total, total_in_base_currency,
                                 version, status, services_amount, goods_amount, tax_amount, fiscal_attributes, currency_code, supplier_name, supplier_tax_id, supplier_tax_id_type, supplier_tax_id_country, supplier_country)
       VALUES ($1, $2, $3, '2026-09-05', '2026-09-05', 1180.50, 1180.50, 1, 'OPEN', 0, 1000, 180.50, '{}'::jsonb, 'DOP', (SELECT name FROM suppliers WHERE id = $2), (SELECT "taxId" FROM suppliers WHERE id = $2), (SELECT identity_document_type_code FROM suppliers WHERE id = $2), (SELECT identity_document_country FROM suppliers WHERE id = $2), (SELECT country FROM suppliers WHERE id = $2))`,
      [organizationId, supplierId, number],
    );
  const eventOf = async (receivedId: string) => db.admin.getRepository(FiscalDocumentEvent).findOneByOrFail({ organizationId, receivedDocumentId: receivedId });
  const tag = (xml: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1];
  const accept = (id: string) => answers.answer(organizationId, id, { verdict: CounterpartyVerdict.ACCEPTED, reason: null, declaredBy: null });
  const reject = (id: string, reason: string | null = 'Mercancía no recibida') =>
    answers.answer(organizationId, id, { verdict: CounterpartyVerdict.REJECTED, reason, declaredBy: null });
  const outage = () => new DgiiTransportError('einvoicing.transport.authority_unreachable', FiscalDelivery.NOT_DELIVERED, null, 'ECONNREFUSED');

  it('delivers the same signed ACECF to the supplier and to the DGII, read from the document it answers', () =>
    db.asTenant(organizationId, async () => {
      const { id, number } = await received();

      const answer = await accept(id);

      expect(answer).toMatchObject({ verdict: 'ACCEPTED', reason: null, authority: { status: 'ACCEPTED' }, supplier: { status: 'DELIVERED' }, resendable: false });
      expect(toDgii).toHaveBeenCalledTimes(1);
      expect(toSupplier).toHaveBeenCalledTimes(1);
      const [, , copy] = toDgii.mock.calls[0];
      const [, target, delivered, fileName] = toSupplier.mock.calls[0];
      expect(delivered).toBe(copy);
      expect(target).toMatchObject({ approvalUrl: 'https://proveedor.example.do' });
      // «RNCComprador + e-NCF» names the file (*Descripción Técnica Emisores Electrónicos*).
      expect(fileName).toBe(`${COMPANY}${number}.xml`);
      expect({
        issuer: tag(copy, 'RNCEmisor'), buyer: tag(copy, 'RNCComprador'), number: tag(copy, 'eNCF'),
        date: tag(copy, 'FechaEmision'), total: tag(copy, 'MontoTotal'), verdict: tag(copy, 'Estado'),
      }).toEqual({ issuer: SUPPLIER, buyer: COMPANY, number, date: '05-09-2026', total: '1180.50', verdict: '1' });
      expect(await schema.validate(copy, 'ACECF v.1.0.xsd')).toEqual([]);
      expect(signer.verify(copy)).toBe(true);
    }));

  it('states the reason of a rejection to both, and refuses one without it before anything is kept', () =>
    db.asTenant(organizationId, async () => {
      const { id } = await received();
      await expect(reject(id, '   ')).rejects.toMatchObject({ messageKey: 'einvoicing.do.commercial_rejection_must_state_reason_dgii' });
      expect(await db.admin.getRepository(FiscalDocumentEvent).countBy({ organizationId, receivedDocumentId: id })).toBe(0);

      const answer = await reject(id, 'Precio & cantidad distintos');

      expect(answer).toMatchObject({ verdict: 'REJECTED', reason: 'Precio & cantidad distintos' });
      expect(tag(toSupplier.mock.calls[0][2], 'DetalleMotivoRechazo')).toBe('Precio &amp; cantidad distintos');
    }));

  it('says so when the DGII refuses the copy, and signs it again with the moment it was given', () =>
    db.asTenant(organizationId, async () => {
      const { id } = await received();
      toDgii.mockResolvedValueOnce(REFUSED);

      const answer = await accept(id);

      // It was recorded as sent, and nobody learned that the DGII had turned it away.
      expect(answer).toMatchObject({ authority: { status: 'REJECTED' }, supplier: { status: 'DELIVERED' }, resendable: true });
      expect(answer.authority.messages.map((message) => message.text)).toEqual(['Certificado y/o firma inválida.']);

      const again = await answers.resend(organizationId, id);

      expect(again).toMatchObject({ authority: { status: 'ACCEPTED' }, resendable: false });
      const [first, second] = toDgii.mock.calls.map((call) => call[2]);
      expect(tag(second, 'FechaHoraAprobacionComercial')).toBe(tag(first, 'FechaHoraAprobacionComercial'));
      // The supplier holds it already: it is not told twice.
      expect(toSupplier).toHaveBeenCalledTimes(1);
    }));

  it('sends the DGII the same signed copy by itself once an outage is over', () =>
    db.asTenant(organizationId, async () => {
      const { id } = await received();
      toDgii.mockRejectedValueOnce(outage());

      const answer = await accept(id);
      expect(answer).toMatchObject({ authority: { status: 'CONTINGENCY' }, supplier: { status: 'DELIVERED' }, resendable: true });

      expect(await dgii.resendOwed(organizationId)).toBe(1);

      expect((await answers.answersOf(organizationId, [id])).get(id)).toMatchObject({ authority: { status: 'ACCEPTED', notice: null }, resendable: false });
      expect(toDgii.mock.calls[1][2]).toBe(toDgii.mock.calls[0][2]);
      expect(await dgii.resendOwed(organizationId)).toBe(0);
    }));

  it('keeps the supplier’s copy owed when its service does not answer, without holding the DGII’s', () =>
    db.asTenant(organizationId, async () => {
      const { id } = await received();
      toSupplier.mockRejectedValueOnce(new CounterpartyServiceError('unreachable', 'timeout', true));

      const answer = await accept(id);

      expect(answer).toMatchObject({ authority: { status: 'ACCEPTED' }, supplier: { status: 'PENDING' }, resendable: true });
      expect(answer.supplier.error).toContain('einvoicing.delivery.unreachable');
      const [owed] = await db.admin.query(`SELECT attempts, next_attempt_at > now() AS later FROM fiscal_counterparty_deliveries WHERE event_id = $1`, [(await eventOf(id)).id]);
      expect(owed).toEqual({ attempts: 1, later: true });

      expect(await answers.resend(organizationId, id)).toMatchObject({ supplier: { status: 'DELIVERED' }, resendable: false });
      expect(toDgii).toHaveBeenCalledTimes(1);
    }));

  it('tells the person to answer by other means a supplier with no service, and still copies the DGII', () =>
    db.asTenant(organizationId, async () => {
      const notElectronic = await received();
      lookup.mockResolvedValueOnce(null);
      expect(await accept(notElectronic.id)).toMatchObject({ authority: { status: 'ACCEPTED' }, supplier: { status: 'NOT_ELECTRONIC' }, resendable: false });

      const noService = await received();
      lookup.mockResolvedValueOnce({ rnc: SUPPLIER, name: null, receptionUrl: 'https://proveedor.example.do', approvalUrl: null, authenticationUrl: null });
      expect(await accept(noService.id)).toMatchObject({ authority: { status: 'ACCEPTED' }, supplier: { status: 'SKIPPED' } });
      expect(toSupplier).not.toHaveBeenCalled();
    }));

  it('gives one answer: the same one again sends nothing, and another is refused once somebody holds it', () =>
    db.asTenant(organizationId, async () => {
      const { id } = await received();
      await accept(id);
      expect(await accept(id)).toMatchObject({ verdict: 'ACCEPTED' });
      expect(toDgii).toHaveBeenCalledTimes(1);
      expect(toSupplier).toHaveBeenCalledTimes(1);
      await expect(reject(id)).rejects.toMatchObject({ messageKey: 'einvoicing.received.answer_already_given' });
      await expect(answers.resend(organizationId, id)).rejects.toMatchObject({ messageKey: 'einvoicing.received.answer_already_delivered' });
    }));

  it('lets an answer that reached nobody be corrected', () =>
    db.asTenant(organizationId, async () => {
      const { id } = await received();
      lookup.mockResolvedValue(null);
      toDgii.mockRejectedValueOnce(outage());
      const first = await accept(id);
      expect(first.authority.status).toBe('CONTINGENCY');

      const corrected = await reject(id);

      expect(corrected).toMatchObject({ verdict: 'REJECTED', reason: 'Mercancía no recibida', authority: { status: 'ACCEPTED' } });
      // It is dated when this answer was given, not the one nobody received.
      expect(corrected.answeredAt.getTime()).toBeGreaterThan(first.answeredAt.getTime());
      expect(await db.admin.getRepository(FiscalDocumentEvent).countBy({ organizationId, receivedDocumentId: id })).toBe(1);
    }));

  it('does not reject what is recorded as a purchase, nor lets a rejected one be entered', () =>
    db.asTenant(organizationId, async () => {
      const recorded = await received();
      await recordBill(recorded.number);
      await expect(reject(recorded.id)).rejects.toMatchObject({ messageKey: 'einvoicing.received.recorded_as_purchase' });
      expect(toDgii).not.toHaveBeenCalled();
      expect(toSupplier).not.toHaveBeenCalled();
      // Accepting it says what entering it already did.
      expect(await accept(recorded.id)).toMatchObject({ verdict: 'ACCEPTED' });

      const refused = await received();
      await reject(refused.id);
      await expect(bills.suggest(organizationId, null, refused.id)).rejects.toMatchObject({
        messageKey: 'accounts_payable.supplier_document_refused_by_company',
      });
      const listed = (await bills.list(organizationId)).items.find((row) => row.id === refused.id);
      expect(listed).toMatchObject({ issuerName: 'Ferretería Pérez & Hijos', takesAnswer: true, answer: { verdict: 'REJECTED' } });
    }));

  it('answers only a valid document, addressed to this company, of a type that takes one', () =>
    db.asTenant(organizationId, async () => {
      const another = await received({ buyer: '130456781' });
      await expect(accept(another.id)).rejects.toMatchObject({ messageKey: 'einvoicing.received.addressed_to_another' });

      const consumo = await received({ type: '32' });
      await expect(accept(consumo.id)).rejects.toMatchObject({ messageKey: 'einvoicing.received.type_takes_no_answer' });

      const annulled = await received();
      verify.mockResolvedValueOnce({ checked: true, status: ReceivedAuthorityStatus.REJECTED, checkedAt: new Date() });
      await expect(accept(annulled.id)).rejects.toMatchObject({ messageKey: 'einvoicing.received.not_accepted_by_authority' });
      expect(toDgii).not.toHaveBeenCalled();
      expect(toSupplier).not.toHaveBeenCalled();
    }));

  it('sends one answer when two people give it at once', async () => {
    const { id } = await db.asTenant(organizationId, () => received());
    // Two people at once are two connections, each in the company's own unit of work.
    const results = await Promise.allSettled([db.asTenant(organizationId, () => accept(id)), db.asTenant(organizationId, () => reject(id))]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(toDgii).toHaveBeenCalledTimes(1);
    expect(toSupplier).toHaveBeenCalledTimes(1);
  });

  afterAll(() => db?.close());
});
