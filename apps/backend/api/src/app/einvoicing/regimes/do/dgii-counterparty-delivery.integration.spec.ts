import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  newId,
  openAppRoleHarness,
  purgeFiscalRecords,
} from '../../../common/database/testing/integration-db';
import { ServiceUnavailableError } from '../../../i18n/localized.exception';
import { DgiiCounterpartyDeliveryService, MAX_DELIVERY_ATTEMPTS } from './dgii-counterparty-delivery.service';
import { DirectoryUnavailableError } from './dgii-directory.service';
import { CounterpartyServiceError } from './dgii-counterparty-client';

const ISSUER = '130862346';
const BUYER = '131246753';

const ecf = (eNcf: string, buyer: string | null = BUYER) =>
  `<ECF><Encabezado><IdDoc><TipoeCF>31</TipoeCF><eNCF>${eNcf}</eNCF></IdDoc><Emisor><RNCEmisor>${ISSUER}</RNCEmisor></Emisor>` +
  (buyer ? `<Comprador><RNCComprador>${buyer}</RNCComprador></Comprador>` : '') +
  `</Encabezado></ECF>`;

const arecf = (eNcf: string, estado: 0 | 1, motive?: number, buyer = BUYER) =>
  `<?xml version="1.0" encoding="utf-8"?><ARECF><DetalleAcusedeRecibo><Version>1.0</Version><RNCEmisor>${ISSUER}</RNCEmisor>` +
  `<RNCComprador>${buyer}</RNCComprador><eNCF>${eNcf}</eNCF><Estado>${estado}</Estado>` +
  (motive ? `<CodigoMotivoNoRecibido>${motive}</CodigoMotivoNoRecibido>` : '') +
  `<FechaHoraAcuseRecibo>05-09-2026 10:00:00</FechaHoraAcuseRecibo></DetalleAcusedeRecibo></ARECF>`;

/**
 * Step 3 of the emisor-receptor model, against the migrated schema (audit 2026-12-12, N-01): the
 * sweep, the lease, the directory's three answers, the buyer's acknowledgement and the retries.
 */
describeWithDb('delivery of an accepted e-CF to the buyer, against the real schema', () => {
  let db: AppRoleHarness;
  let organizationId: string;
  let service: DgiiCounterpartyDeliveryService;
  const lookup = jest.fn();
  const deliver = jest.fn();
  const submissions: string[] = [];
  let counter = 100;
  let customerId: string;

  const directoryEntry = { rnc: BUYER, name: 'Cliente Receptor SRL', receptionUrl: 'https://receptor.example.do/ecf', approvalUrl: null, authenticationUrl: null };

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'counterparty-delivery');
    customerId = await newId(db.admin);
    await db.admin.query(`INSERT INTO customers (id, organization_id, "companyName", email) VALUES ($1, $2, 'Cliente', $3)`, [
      customerId,
      organizationId,
      `cliente-${customerId}@ejemplo.test`,
    ]);
    service = new DgiiCounterpartyDeliveryService(
      db.uow,
      { testCertificatesAllowed: () => true } as never,
      { lookup } as never,
      { deliver } as never,
      { verify: () => true } as never,
      { validate: async () => [] } as never,
      { get: () => undefined } as never,
    );
    jest.spyOn(service as unknown as { certificate: () => Promise<unknown> }, 'certificate').mockResolvedValue({});
  });

  afterAll(async () => {
    if (db?.admin.isInitialized) {
      await purgeFiscalRecords(db.admin, [
        ['DELETE FROM fiscal_counterparty_deliveries WHERE organization_id = $1', [organizationId]],
        ['DELETE FROM fiscal_submissions WHERE organization_id = $1', [organizationId]],
        ['DELETE FROM fiscal_contingencies WHERE organization_id = $1', [organizationId]],
        ['DELETE FROM invoices WHERE organization_id = $1', [organizationId]],
      ]);
    }
    await dropTestOrganization(db.admin, organizationId);
  });

  beforeEach(() => {
    lookup.mockReset().mockResolvedValue(directoryEntry);
    deliver.mockReset();
  });

  /** An issued invoice and its submission, in the given state; returns the submission id. */
  async function filed(status = 'ACCEPTED', type = 'E31', buyer: string | null = BUYER): Promise<{ submissionId: string; eNcf: string }> {
    const eNcf = `E31${String(++counter).padStart(10, '0')}`;
    const invoiceId = await newId(db.admin);
    await db.admin.query(
      `INSERT INTO invoices (id, organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate",
                             subtotal, tax, total, balance, total_in_base_currency, version, customer_id, currency_code)
       VALUES ($1, $2, $3, 'Cliente', '2026-09-05', '2026-10-05', 100, 18, 118, 118, 118, 1, $4, 'DOP')`,
      [invoiceId, organizationId, `F-${eNcf}`, customerId],
    );
    const [row] = await db.admin.query(
      `INSERT INTO fiscal_submissions (organization_id, invoice_id, country_code, regime, fiscal_number, document_type, status, payload, sealed_at, responded_at)
       VALUES ($1, $2, 'DO', 'DGII e-CF', $3, $4, $5, $6, now(), now()) RETURNING id`,
      [organizationId, invoiceId, eNcf, type, status, ecf(eNcf, buyer)],
    );
    submissions.push(row.id);
    return { submissionId: row.id, eNcf };
  }

  const deliveryOf = async (submissionId: string) =>
    (await db.admin.query(`SELECT * FROM fiscal_counterparty_deliveries WHERE submission_id = $1`, [submissionId]))[0];

  async function due(submissionId: string): Promise<string> {
    await service.enqueue(organizationId);
    return (await deliveryOf(submissionId)).id;
  }

  it('sweeps accepted deliverable e-CF into the outbox once, and nothing else', () =>
    db.asTenant(organizationId, async () => {
      const accepted = await filed();
      const rejected = await filed('REJECTED');
      const consumo = await filed('ACCEPTED', 'E32');
      await service.enqueue(organizationId);
      expect(await service.enqueue(organizationId)).toBe(0);
      expect(await deliveryOf(accepted.submissionId)).toMatchObject({ status: 'PENDING', fiscal_number: accepted.eNcf, document_type: 'E31' });
      expect(await deliveryOf(rejected.submissionId)).toBeUndefined();
      expect(await deliveryOf(consumo.submissionId)).toBeUndefined();
    }));

  it('delivers an e-CF accepted long ago that no pass looked at: there is no window (F-04)', () =>
    db.asTenant(organizationId, async () => {
      const old = await filed();
      await db.admin.query(`UPDATE fiscal_submissions SET responded_at = now() - interval '120 days' WHERE id = $1`, [old.submissionId]);
      await service.enqueue(organizationId);
      expect(await deliveryOf(old.submissionId)).toMatchObject({ status: 'PENDING', fiscal_number: old.eNcf });
    }));

  it('looks at each accepted filing once, queued or not, so the next pass reads only what is new', () =>
    db.asTenant(organizationId, async () => {
      const consumo = await filed('ACCEPTED', 'E32');
      const accepted = await filed();
      await service.enqueue(organizationId);
      const swept: Array<{ id: string; counterparty_swept_at: Date | null }> = await db.admin.query(
        `SELECT id, counterparty_swept_at FROM fiscal_submissions WHERE id = ANY($1::uuid[])`,
        [[consumo.submissionId, accepted.submissionId]],
      );
      expect(swept.every((row) => row.counterparty_swept_at !== null)).toBe(true);
      const [{ n }] = await db.admin.query(
        `SELECT count(*)::int AS n FROM fiscal_submissions
          WHERE organization_id = $1 AND country_code = 'DO' AND counterparty_swept_at IS NULL AND status IN ('ACCEPTED', 'ACCEPTED_WITH_OBSERVATIONS')`,
        [organizationId],
      );
      expect(n).toBe(0);
    }));

  it('a filing accepted after a pass is looked at by the next one', () =>
    db.asTenant(organizationId, async () => {
      const pending = await filed('SENT');
      await service.enqueue(organizationId);
      expect(await deliveryOf(pending.submissionId)).toBeUndefined();
      await db.admin.query(`UPDATE fiscal_submissions SET status = 'ACCEPTED', responded_at = now() WHERE id = $1`, [pending.submissionId]);
      await service.enqueue(organizationId);
      expect(await deliveryOf(pending.submissionId)).toMatchObject({ status: 'PENDING' });
    }));

  it('does not deliver an e-CF that replaces a paper comprobante: that goes to the DGII only', () =>
    db.asTenant(organizationId, async () => {
      const replacement = await filed();
      const [contingency] = await db.admin.query(
        `INSERT INTO fiscal_contingencies (organization_id, country_code, scope, started_at, reason)
         VALUES ($1, 'DO', 'TOTAL', now() - interval '1 day', 'falla del sistema') RETURNING id`,
        [organizationId],
      );
      await db.admin.query(
        `UPDATE fiscal_submissions SET replaces_fiscal_number = 'B0100000001', replaces_issued_on = '2026-09-01', contingency_id = $2 WHERE id = $1`,
        [replacement.submissionId, contingency.id],
      );
      await service.enqueue(organizationId);
      expect(await deliveryOf(replacement.submissionId)).toBeUndefined();
    }));

  it('delivers the signed e-CF as filed and keeps the buyer’s acknowledgement', () =>
    db.asTenant(organizationId, async () => {
      const { submissionId, eNcf } = await filed();
      const id = await due(submissionId);
      deliver.mockResolvedValueOnce({ status: 200, body: arecf(eNcf, 0), endpoint: 'https://receptor.example.do/ecf/fe/recepcion/api/ecf' });

      const { delivery } = await service.deliver(id, organizationId);

      expect(lookup).toHaveBeenCalledWith(organizationId, BUYER, {});
      const [, target, xml, fileName] = deliver.mock.calls[0];
      expect(target).toEqual({ receptionUrl: directoryEntry.receptionUrl, authenticationUrl: null });
      expect(xml).toBe(ecf(eNcf));
      expect(fileName).toBe(`${ISSUER}${eNcf}.xml`);
      expect(delivery?.status).toBe('DELIVERED');
      const row = await deliveryOf(submissionId);
      expect(row).toMatchObject({ status: 'DELIVERED', counterparty_tax_id: BUYER, counterparty_name: 'Cliente Receptor SRL', attempts: 1, next_attempt_at: null });
      expect(row.delivered_at).toBeInstanceOf(Date);
      expect(row.acknowledgement).toContain('<Estado>0</Estado>');
      // No certificate chain in the fixture: kept, and said not to verify as the buyer's.
      expect(row.acknowledgement_verified).toBe(false);
      expect(row.messages).toContain('einvoicing.delivery.acknowledgement_signer_not_buyer');
    }));

  it('records a «not received» with its motive, and counts a duplicate as delivered', () =>
    db.asTenant(organizationId, async () => {
      const refused = await filed();
      deliver.mockResolvedValueOnce({ status: 200, body: arecf(refused.eNcf, 1, 2), endpoint: 'https://x' });
      await service.deliver(await due(refused.submissionId), organizationId);
      expect(await deliveryOf(refused.submissionId)).toMatchObject({ status: 'NOT_RECEIVED', reason_code: '2', delivered_at: null });

      const duplicate = await filed();
      deliver.mockResolvedValueOnce({ status: 200, body: arecf(duplicate.eNcf, 1, 3), endpoint: 'https://x' });
      await service.deliver(await due(duplicate.submissionId), organizationId);
      expect(await deliveryOf(duplicate.submissionId)).toMatchObject({ status: 'DELIVERED' });
    }));

  it('reads an acknowledgement that came with a 4xx as the buyer’s answer', () =>
    db.asTenant(organizationId, async () => {
      const { submissionId, eNcf } = await filed();
      deliver.mockRejectedValueOnce(new CounterpartyServiceError('refused', 'HTTP 400', false, arecf(eNcf, 1, 1)));
      await service.deliver(await due(submissionId), organizationId);
      expect(await deliveryOf(submissionId)).toMatchObject({ status: 'NOT_RECEIVED', reason_code: '1' });
    }));

  it('tells a buyer that is not an electronic receptor, and a document with no buyer to deliver to', () =>
    db.asTenant(organizationId, async () => {
      const consumer = await filed();
      lookup.mockResolvedValueOnce(null);
      await service.deliver(await due(consumer.submissionId), organizationId);
      expect(await deliveryOf(consumer.submissionId)).toMatchObject({ status: 'NOT_ELECTRONIC', counterparty_tax_id: BUYER });

      const anonymous = await filed('ACCEPTED', 'E31', null);
      await service.deliver(await due(anonymous.submissionId), organizationId);
      expect(await deliveryOf(anonymous.submissionId)).toMatchObject({ status: 'SKIPPED', last_error: 'einvoicing.delivery.no_buyer_tax_id' });

      const noDirectory = await filed();
      lookup.mockRejectedValueOnce(new DirectoryUnavailableError());
      await service.deliver(await due(noDirectory.submissionId), organizationId);
      expect(await deliveryOf(noDirectory.submissionId)).toMatchObject({ status: 'SKIPPED', last_error: 'einvoicing.delivery.directory_unavailable' });
      expect(deliver).not.toHaveBeenCalled();
    }));

  it('leases an attempt, retries with a growing interval, and gives up after the last one', () =>
    db.asTenant(organizationId, async () => {
      const { submissionId } = await filed();
      const id = await due(submissionId);
      deliver.mockRejectedValueOnce(new CounterpartyServiceError('unreachable', 'ECONNREFUSED', true));
      await service.deliver(id, organizationId);
      let row = await deliveryOf(submissionId);
      expect(row).toMatchObject({ status: 'PENDING', attempts: 1, endpoint: directoryEntry.receptionUrl });
      expect(row.last_error).toContain('einvoicing.delivery.unreachable');
      const minutes = (new Date(row.next_attempt_at).getTime() - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(4);
      expect(minutes).toBeLessThan(6);

      // Not due yet: nobody else may take it.
      await expect(service.deliver(id, organizationId)).resolves.toEqual({ delivery: null, authorityUnreachable: false });

      await db.admin.query(`UPDATE fiscal_counterparty_deliveries SET attempts = $2, next_attempt_at = now() WHERE id = $1`, [id, MAX_DELIVERY_ATTEMPTS - 1]);
      deliver.mockRejectedValueOnce(new CounterpartyServiceError('unreachable', 'ETIMEDOUT', true));
      await service.deliver(id, organizationId);
      row = await deliveryOf(submissionId);
      expect(row).toMatchObject({ status: 'FAILED', attempts: MAX_DELIVERY_ATTEMPTS, next_attempt_at: null });
    }));

  it('does not take an acknowledgement of another document for this one', () =>
    db.asTenant(organizationId, async () => {
      const { submissionId } = await filed();
      deliver.mockResolvedValueOnce({ status: 200, body: arecf('E310000099999', 0), endpoint: 'https://x' });
      await service.deliver(await due(submissionId), organizationId);
      const row = await deliveryOf(submissionId);
      expect(row).toMatchObject({ status: 'PENDING', delivered_at: null });
      expect(row.last_error).toContain('einvoicing.delivery.unreadable_answer');
    }));

  it('says when the authority’s directory could not be reached, so the pass stops', () =>
    db.asTenant(organizationId, async () => {
      const { submissionId } = await filed();
      lookup.mockRejectedValueOnce(new ServiceUnavailableError('einvoicing.transport.authority_unreachable'));
      const outcome = await service.deliver(await due(submissionId), organizationId);
      expect(outcome.authorityUnreachable).toBe(true);
      expect(await deliveryOf(submissionId)).toMatchObject({ status: 'PENDING', last_error: 'einvoicing.transport.authority_unreachable' });
    }));

  it('attempts again on demand, but never resends a delivered document', () =>
    db.asTenant(organizationId, async () => {
      const failed = await filed();
      const id = await due(failed.submissionId);
      await db.admin.query(`UPDATE fiscal_counterparty_deliveries SET status = 'FAILED', attempts = 10, next_attempt_at = NULL WHERE id = $1`, [id]);
      deliver.mockResolvedValueOnce({ status: 200, body: arecf(failed.eNcf, 0), endpoint: 'https://x' });
      await expect(service.retryNow(organizationId, failed.submissionId)).resolves.toMatchObject({ status: 'DELIVERED', attempts: 1, hasAcknowledgement: true });
      await expect(service.retryNow(organizationId, failed.submissionId)).rejects.toMatchObject({ messageKey: 'einvoicing.delivery.already_delivered' });
      await expect(service.acknowledgementOf(organizationId, failed.submissionId)).resolves.toContain('<ARECF>');
    }));

  it('does not take an answer without an acknowledgement for a delivery', () =>
    db.asTenant(organizationId, async () => {
      const silent = await filed();
      deliver.mockResolvedValueOnce({ status: 200, body: '', endpoint: 'https://x' });
      await service.deliver(await due(silent.submissionId), organizationId);
      const silentRow = await deliveryOf(silent.submissionId);
      expect(silentRow).toMatchObject({ status: 'PENDING', delivered_at: null });
      expect(silentRow.last_error).toContain('einvoicing.delivery.no_acknowledgement');

      const unknown = await filed();
      deliver.mockResolvedValueOnce({ status: 200, body: arecf(unknown.eNcf, 0).replace('<Estado>0</Estado>', '<Estado>7</Estado>'), endpoint: 'https://x' });
      await service.deliver(await due(unknown.submissionId), organizationId);
      const unknownRow = await deliveryOf(unknown.submissionId);
      expect(unknownRow).toMatchObject({ status: 'PENDING', delivered_at: null });
      expect(unknownRow.last_error).toContain('einvoicing.delivery.no_acknowledgement');
    }));

  it('never cuts short an attempt in flight with a manual retry', () =>
    db.asTenant(organizationId, async () => {
      const { submissionId, eNcf } = await filed();
      const id = await due(submissionId);
      let release: (value: unknown) => void = () => undefined;
      deliver.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
      const first = service.deliver(id, organizationId);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect((await deliveryOf(submissionId)).leased_until).toBeInstanceOf(Date);

      await expect(service.retryNow(organizationId, submissionId)).rejects.toMatchObject({ messageKey: 'einvoicing.delivery.in_flight' });
      expect(deliver).toHaveBeenCalledTimes(1);

      release({ status: 200, body: arecf(eNcf, 0), endpoint: 'https://x' });
      await first;
      expect(await deliveryOf(submissionId)).toMatchObject({ status: 'DELIVERED', leased_until: null });
    }));

  afterAll(() => db?.close());
});
